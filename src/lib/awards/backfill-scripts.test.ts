import { beforeEach, describe, expect, it, vi } from "vitest";
import { MASTER_BADGES } from "../../../scripts/build-all-badges.mjs";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  end: vi.fn(),
  insertAwardGrants: vi.fn(),
}));

vi.mock("pg", () => ({
  default: {
    Client: class {
      connect = async () => {};
      query = mocks.query;
      end = mocks.end;
    },
  },
}));
vi.mock("@next/env", () => ({ default: { loadEnvConfig: vi.fn() } }));
vi.mock("../../../scripts/postgres-awards.mjs", () => ({
  insertAwardGrants: mocks.insertAwardGrants,
}));

const scripts = {
  "backfill-awards.mjs": () => import("../../../scripts/backfill-awards.mjs"),
  "sync-and-backfill-awards.mjs": () =>
    import("../../../scripts/sync-and-backfill-awards.mjs"),
};

/** One pilot's PIREPs in filing order: a = approved, r = rejected, p = pending. */
function storePireps(history: string) {
  const status: Record<string, number> = { p: 0, a: 1, r: 2 };
  const pireps = [...history].map((letter) => ({
    departure: "ZGGG",
    arrival: "ZBAD",
    flighttime: 3600,
    date: "2026-12-01",
    status: status[letter],
    aircraftName: null,
  }));

  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes("information_schema")) {
      return {
        rows: ["name_zh", "description_zh", "category", "criteria"].map(
          (column_name) => ({ column_name }),
        ),
      };
    }
    if (/FROM "?pilots"?/.test(sql)) {
      return { rows: [{ id: 1, callsign: "TEST1", name: "Test One", joined: null }] };
    }
    if (/FROM "?pireps"?/.test(sql)) {
      expect(sql).toContain("ORDER BY p.id");
      return {
        rows: pireps.filter((pirep) => !sql.includes("p.status = 1") || pirep.status === 1),
      };
    }
    if (/FROM "?awards"?\s/.test(sql)) return { rows: MASTER_BADGES };
    return { rows: [] };
  });
}

describe.each(Object.keys(scripts) as Array<keyof typeof scripts>)("%s", (name) => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, "log").mockImplementation(() => {});
    mocks.insertAwardGrants.mockImplementation(async (_connection, grants) => grants.length);
  });

  async function grantedNames() {
    await scripts[name]();
    await vi.waitFor(() => expect(mocks.end).toHaveBeenCalled());
    const grants: [number, number, Date][] = mocks.insertAwardGrants.mock.calls.flatMap(
      ([, rows]) => rows,
    );
    return grants.map(([awardId]) => MASTER_BADGES.find((badge) => badge.id === awardId)?.name);
  }

  it("grants neither night awards nor a clean record across a rejection", async () => {
    storePireps(`${"a".repeat(19)}r${"a".repeat(19)}p`);

    const names = await grantedNames();

    expect(names).toContain("Crossroads"); // 25 approved flights
    for (const award of [
      "Night Owl Aviator",
      "Midnight Cruiser 10",
      "Midnight Phantom 30",
      "Clean Record 20",
    ]) {
      expect(names).not.toContain(award);
    }
  });

  it("grants Clean Record 20 for 20 approvals in a row", async () => {
    storePireps(`r${"a".repeat(20)}`);

    expect(await grantedNames()).toContain("Clean Record 20");
  });
});
