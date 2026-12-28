import { Duplex } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Login = "accepted" | "dropped" | "dropped during setup" | "unanswered";

/** Speaks just enough of the PostgreSQL protocol to log in and to answer every statement. */
class FakeConnection extends Duplex {
  statements: string[] = [];
  /** What happens to statements: answered, lost without a trace, or cut off by a closing connection. */
  network: "up" | "silent" | "closing" = "up";
  private loggedIn = false;

  constructor(private readonly login: Login = "accepted") { super(); }
  connect() { queueMicrotask(() => this.emit("connect")); return this; }
  setNoDelay() { return this; }
  setKeepAlive() { return this; }
  ref() { return this; }
  unref() { return this; }
  _read() {}
  _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void) {
    done();
    if (!this.loggedIn) return this.answerLogin();
    if (chunk[0] === "X".charCodeAt(0) && this.network === "up") { this.destroy(); return; }
    if (chunk[0] !== "Q".charCodeAt(0)) return;
    this.statements.push(chunk.subarray(5, -1).toString());
    if (this.login === "dropped during setup" || this.network === "closing") this.destroy();
    else if (this.network === "up") this.push(Buffer.concat([message("C", Buffer.from("SELECT 0\0")), READY]));
  }
  private answerLogin() {
    if (this.login === "unanswered") return;
    if (this.login === "dropped") { this.destroy(); return; }
    this.loggedIn = true;
    this.push(Buffer.concat([message("R", int32(0)), READY]));
  }
}
const int32 = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(value); return bytes; };
const message = (type: string, body: Buffer) => Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);
const READY = message("Z", Buffer.from("I"));

const server = vi.hoisted(() => ({ connections: [] as unknown[], opened: 0 }));
vi.mock("./database-config.mjs", async (importActual) => {
  const { postgresDatabaseConfiguration } = await importActual<typeof import("./database-config.mjs")>();
  const configuration = postgresDatabaseConfiguration({ DB_HOST: "database.test", DB_SSL: "false" });
  const stream = () => server.connections[server.opened++];
  return {
    postgresDatabaseConfiguration: () => ({ ...configuration, dialectOptions: { ...configuration.dialectOptions, stream } }),
  };
});

describe("database connections in a process that Vercel freezes between requests", () => {
  const warn = vi.spyOn(console, "warn");

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    warn.mockReset();
  });
  afterEach(() => { vi.useRealTimers(); });

  async function databaseWith(...connections: FakeConnection[]) {
    Object.assign(server, { connections, opened: 0 });
    return (await import("./database")).default;
  }

  /** Runs a statement and lets at most this much time pass until it settles. */
  async function run(database: Awaited<ReturnType<typeof databaseWith>>, sql: string, milliseconds = 0) {
    const outcome = vi.fn();
    database.query(sql).then(() => outcome("answered"), (error: Error) => outcome(String(error)));
    await vi.advanceTimersByTimeAsync(milliseconds);
    return outcome.mock.calls[0]?.[0] ?? "still waiting";
  }

  it("replaces a connection that sat idle through a freeze", async () => {
    const [forgotten, fresh] = [new FakeConnection(), new FakeConnection()];
    const database = await databaseWith(forgotten, fresh);
    expect(await run(database, "SELECT 'before'")).toBe("answered");

    // Ten minutes pass on the clock while the pool's idle timer stands still.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    forgotten.network = "silent";

    expect(await run(database, "SELECT 'after'")).toBe("answered");
    expect(fresh.statements).toContain("SELECT 'after'");
  });

  it("keeps one connection for as long as it stays in use", async () => {
    const database = await databaseWith(new FakeConnection(), new FakeConnection());
    for (let elapsed = 0; elapsed < 6000; elapsed += 600) {
      expect(await run(database, "SELECT 1", 600)).toBe("answered");
    }
    expect(server.opened).toBe(1);
  });

  it.each<Login>(["dropped", "dropped during setup"])("opens another connection when a login is %s, and logs it", async (login) => {
    const accepted = new FakeConnection();
    const database = await databaseWith(new FakeConnection(login), accepted);
    expect(await run(database, "UPDATE pilots SET grade = 3", 500)).toBe("answered");
    expect(accepted.statements).toContain("UPDATE pilots SET grade = 3");
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/Could not open a connection: .*Connection terminated/));
  });

  it("answers within Vercel's 10 seconds when a login gets no reply", async () => {
    const database = await databaseWith(new FakeConnection("unanswered"), new FakeConnection());
    expect(await run(database, "SELECT 1", 5000)).toBe("answered");
  });

  it("never repeats a statement that reached the database", async () => {
    const connection = new FakeConnection();
    const database = await databaseWith(connection, new FakeConnection());
    expect(await run(database, "SELECT 1")).toBe("answered");
    connection.network = "closing";
    expect(await run(database, "UPDATE pilots SET grade = 3", 5000)).toBe("SequelizeDatabaseError: Connection terminated unexpectedly");
    expect(server.opened).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("gives up on an unanswered query and does not use its connection again", async () => {
    const [silent, fresh] = [new FakeConnection(), new FakeConnection()];
    const database = await databaseWith(silent, fresh);
    expect(await run(database, "SELECT 1")).toBe("answered");
    silent.network = "silent";
    expect(await run(database, "SELECT 2", 17_000)).toBe("SequelizeDatabaseError: Query read timeout");
    expect(await run(database, "SELECT 3")).toBe("answered");
    expect(fresh.statements).toContain("SELECT 3");
  });
});
