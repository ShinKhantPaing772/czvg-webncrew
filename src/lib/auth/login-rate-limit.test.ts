import { beforeEach, describe, expect, it, vi } from "vitest";

const cache = vi.hoisted(() => ({ counters: new Map<string, number>(), broken: false }));
vi.mock("@/lib/utils/if-cache", () => ({
  incrementCounter: async (key: string, seconds: number) => {
    if (cache.broken) throw new Error("no database");
    expect(seconds).toBe(15 * 60);
    cache.counters.set(key, (cache.counters.get(key) ?? 0) + 1);
    return cache.counters.get(key);
  },
  deleteCached: async (key: string) => {
    if (cache.broken) throw new Error("no database");
    cache.counters.delete(key);
  },
}));

import { clearLoginAttempts, isLoginRateLimited } from "./login-rate-limit";

const EMAIL = "pilot@example.com";
const from = (ip: string) => new Request("http://localhost/api/auth", { headers: { "x-forwarded-for": ip } });

/** Tries to log in this many times and returns how many attempts were let through. */
async function attempts(count: number, ip: string, email = EMAIL) {
  let allowed = 0;
  for (let i = 0; i < count; i += 1) {
    if (!(await isLoginRateLimited(email, from(ip)))) allowed += 1;
  }
  return allowed;
}

describe("login rate limit", () => {
  beforeEach(() => {
    cache.counters.clear();
    cache.broken = false;
  });

  it("allows 10 attempts on an account from one address", async () => {
    expect(await attempts(200, "192.0.2.1")).toBe(10);
  });

  it("does not let one address lock the pilot out elsewhere, or block other accounts", async () => {
    await attempts(200, "192.0.2.1");
    expect(await attempts(1, "192.0.2.2")).toBe(1);
    expect(await attempts(1, "192.0.2.1", "other@example.com")).toBe(1);
  });

  it("allows 50 attempts on an account from all addresses together", async () => {
    let allowed = 0;
    for (let i = 1; i <= 20; i += 1) allowed += await attempts(10, `192.0.2.${i}`);
    expect(allowed).toBe(50);
  });

  it("starts over once the pilot has shown who they are", async () => {
    await attempts(200, "192.0.2.1");
    await clearLoginAttempts(EMAIL, from("192.0.2.1"));
    expect(await attempts(1, "192.0.2.1")).toBe(1);
  });

  it("keeps emails and addresses out of the stored keys", async () => {
    await attempts(1, "192.0.2.1");
    expect([...cache.counters.keys()].join()).not.toMatch(/pilot|example|192/);
  });

  it("does not keep pilots out when the counter fails", async () => {
    cache.broken = true;
    expect(await attempts(1, "192.0.2.1")).toBe(1);
    await expect(clearLoginAttempts(EMAIL, from("192.0.2.1"))).resolves.toBeUndefined();
  });
});
