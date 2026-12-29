import { beforeEach, describe, expect, it, vi } from "vitest";
import { MASTER_BADGES } from "./catalog";
import type { AwardCriteria } from "./evaluator";
import { evaluateCriteria } from "./rules.mjs";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  findPilot: vi.fn(),
  findPireps: vi.fn(),
  findGrants: vi.fn(),
  findAwards: vi.fn(),
  createAward: vi.fn(),
  bulkCreateGrants: vi.fn(),
  bulkCreateNotifications: vi.fn(),
}));

vi.mock("@/lib/database", () => ({
  default: {
    transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/models", () => ({
  models: {
    Pilot: { findByPk: mocks.findPilot },
    Pirep: { findAll: mocks.findPireps },
    AwardGranted: {
      findAll: mocks.findGrants,
      bulkCreate: mocks.bulkCreateGrants,
    },
    Award: { findAll: mocks.findAwards, create: mocks.createAward },
    Notification: { bulkCreate: mocks.bulkCreateNotifications },
  },
}));

import { evaluateAndGrantAwards, getPilotBadgesOverview } from "./evaluator";

const NIGHT_AWARDS = ["Night Owl Aviator", "Midnight Cruiser 10", "Midnight Phantom 30"];

/** Stores PIREPs in filing order: a = approved, r = rejected, p = pending. */
function storePireps(history: string) {
  const status: Record<string, number> = { p: 0, a: 1, r: 2 };
  const pireps = [...history].map((letter, index) => ({
    id: index + 1,
    departure: "ZGGG",
    arrival: "ZBAD",
    flighttime: 3600,
    date: "2026-12-01", // a DATE column: no time of day
    status: status[letter],
    Aircraft: null,
  }));
  mocks.findPireps.mockImplementation(async ({ where }) =>
    pireps.filter((pirep) => where.status === undefined || pirep.status === where.status),
  );
}

describe("evaluateCriteria", () => {
  const dummyStats = {
    totalHours: 10,
    totalFlights: 4,
    maxSingleDurationHours: 4.5,
    airportCounts: new Map([
      ["ZGGG", 3],
      ["ZBAD", 2],
      ["KLAX", 1],
    ]),
    routeCounts: new Map([
      ["ZGGG-ZBAD", 2],
      ["ZBAD-ZGGG", 2],
    ]),
    aircraftCounts: new Map([
      ["AIRBUS A350-900", 2],
      ["BOEING 777-300ER", 1],
    ]),
    cleanStreak: 1,
    bestCleanStreak: 3,
    membershipDays: 100,
  };

  it("evaluates hours criteria correctly", () => {
    const meetHours: AwardCriteria = { type: "hours", threshold: 10 };
    const failHours: AwardCriteria = { type: "hours", threshold: 50 };

    expect(evaluateCriteria(meetHours, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(meetHours, dummyStats).progress.percentage).toBe(100);

    expect(evaluateCriteria(failHours, dummyStats).meets).toBe(false);
    expect(evaluateCriteria(failHours, dummyStats).progress.percentage).toBe(20);
  });

  it("evaluates flights criteria correctly", () => {
    const meetFlights: AwardCriteria = { type: "flights", threshold: 4 };
    const failFlights: AwardCriteria = { type: "flights", threshold: 10 };

    expect(evaluateCriteria(meetFlights, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failFlights, dummyStats).meets).toBe(false);
  });

  it("evaluates airport criteria correctly", () => {
    const meetAirport: AwardCriteria = { type: "airport", icao: "ZGGG", count: 3 };
    const failAirport: AwardCriteria = { type: "airport", icao: "ZGGG", count: 5 };
    const nonExistent: AwardCriteria = { type: "airport", icao: "ZGSZ", count: 1 };

    expect(evaluateCriteria(meetAirport, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failAirport, dummyStats).meets).toBe(false);
    expect(evaluateCriteria(nonExistent, dummyStats).meets).toBe(false);
  });

  it("evaluates aircraft criteria regex match correctly", () => {
    const meetA350: AwardCriteria = { type: "aircraft", match: "A350", count: 2 };
    const failA350: AwardCriteria = { type: "aircraft", match: "A350", count: 3 };
    const meetB777: AwardCriteria = { type: "aircraft", match: "777", count: 1 };

    expect(evaluateCriteria(meetA350, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failA350, dummyStats).meets).toBe(false);
    expect(evaluateCriteria(meetB777, dummyStats).meets).toBe(true);
  });

  it("evaluates route criteria correctly", () => {
    const meetRoute: AwardCriteria = {
      type: "route",
      airports: ["ZGGG", "ZBAD"],
      count: 2,
    };
    const failRoute: AwardCriteria = {
      type: "route",
      airports: ["ZGGG", "ZBAD"],
      count: 5,
    };

    expect(evaluateCriteria(meetRoute, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failRoute, dummyStats).meets).toBe(false);
  });

  it("evaluates single duration hours criteria correctly", () => {
    const meetSingle: AwardCriteria = {
      type: "single_duration_hours",
      threshold: 4,
    };
    const failSingle: AwardCriteria = {
      type: "single_duration_hours",
      threshold: 10,
    };

    expect(evaluateCriteria(meetSingle, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failSingle, dummyStats).meets).toBe(false);
  });

  it("evaluates airports_multi correctly", () => {
    const meetMulti: AwardCriteria = {
      type: "airports_multi",
      airports: ["ZGGG", "ZBAD"],
      count: 5,
    };
    const failMulti: AwardCriteria = {
      type: "airports_multi",
      airports: ["ZGGG", "ZBAD"],
      count: 10,
    };

    expect(evaluateCriteria(meetMulti, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failMulti, dummyStats).meets).toBe(false);
  });

  it("evaluates clean_streak by approvals in a row, not by all approved flights", () => {
    const meetClean: AwardCriteria = { type: "clean_streak", count: 3 };
    const failClean: AwardCriteria = { type: "clean_streak", count: 4 };

    expect(evaluateCriteria(meetClean, dummyStats).meets).toBe(true);
    expect(evaluateCriteria(failClean, dummyStats)).toEqual({
      meets: false,
      progress: {
        current: 1,
        target: 4,
        percentage: 25,
        unit: "flights",
        label: "1 / 4 approved in a row",
      },
    });
  });
});

describe("evaluateAndGrantAwards", () => {
  const transactionObj = {};
  const savepointObj = { parent: transactionObj };

  beforeEach(() => {
    mocks.transaction.mockReset().mockImplementation((optionsOrCallback, callback) =>
      typeof optionsOrCallback === "function" ? optionsOrCallback(transactionObj) : callback(savepointObj),
    );
    mocks.findPilot.mockReset().mockResolvedValue({
      id: 10,
      callsign: "CSN10",
      name: "Pilot Ten",
    });
    mocks.findPireps.mockReset().mockResolvedValue([
      {
        id: 1,
        departure: "ZGGG",
        arrival: "ZBAD",
        flighttime: 7200,
        date: "2026-05-01T10:00:00Z",
        status: 1,
        Aircraft: { id: 1, name: "Airbus A350-900" },
      },
    ]);
    mocks.findGrants.mockReset().mockResolvedValue([]);
    mocks.findAwards.mockReset().mockResolvedValue([
      {
        id: 101,
        name: "First Wings",
        category: "milestone",
        criteria: { type: "flights", threshold: 1 },
      },
      {
        id: 102,
        name: "Century Aviator",
        category: "milestone",
        criteria: { type: "flights", threshold: 100 },
      },
    ]);
    mocks.bulkCreateGrants.mockReset().mockResolvedValue([]);
    mocks.bulkCreateNotifications.mockReset().mockResolvedValue([]);
    mocks.createAward.mockReset().mockRejectedValue(new Error("Catalog insert unavailable"));
  });

  it("grants newly met awards and records grants", async () => {
    const result = await evaluateAndGrantAwards(10);

    expect(result.grantedAwards).toHaveLength(1);
    expect(result.grantedAwards[0].id).toBe(101);
    expect(mocks.bulkCreateGrants).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ awardid: 101, pilotid: 10 }),
      ]),
      expect.any(Object),
    );
  });

  it("stores award notifications as an award id that fits the columns", async () => {
    // 70 characters: the old Chinese sentence around it overflowed VARCHAR(60).
    const longName =
      "Extraordinary Transcontinental Long-Haul Excellence Commendation Award";
    mocks.findAwards.mockResolvedValue([
      {
        id: 7,
        name: longName,
        category: "honor",
        criteria: { type: "flights", threshold: 1 },
      },
    ]);

    await evaluateAndGrantAwards(10);

    const [rows, options] = mocks.bulkCreateNotifications.mock.calls[0];
    expect(options).toEqual({ transaction: savepointObj });
    expect(rows).toContainEqual(
      expect.objectContaining({
        pilotid: 10,
        icon: "award",
        subject: "award_granted",
        content: '{"awardId":7}',
      }),
    );
    for (const row of rows) {
      expect(row.subject).toBe("award_granted");
      expect(row.content.length).toBeLessThanOrEqual(60);
    }
  });

  it("skips previously granted awards", async () => {
    mocks.findGrants.mockResolvedValue([{ awardid: 101 }]);

    const result = await evaluateAndGrantAwards(10);

    expect(result.grantedAwards).toHaveLength(0);
    expect(mocks.bulkCreateGrants).not.toHaveBeenCalled();
  });

  it("isolates a failed optional notification write from the grant transaction", async () => {
    mocks.bulkCreateNotifications.mockRejectedValue(new Error("Notification constraint failed"));
    const result = await evaluateAndGrantAwards(10);
    expect(result.allAwardIds).toContain(101);
    expect(mocks.bulkCreateGrants).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ transaction: transactionObj }));
    expect(mocks.bulkCreateNotifications).toHaveBeenCalledWith(expect.any(Array), { transaction: savepointObj });
  });

  it("isolates a failed catalog insert before using its existing fallback award id", async () => {
    mocks.findAwards.mockResolvedValue([]);
    expect((await evaluateAndGrantAwards(10)).allAwardIds).toContain(101);
    expect(mocks.createAward).toHaveBeenCalledWith(expect.any(Object), { transaction: savepointObj });
    expect(mocks.bulkCreateGrants).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ transaction: transactionObj }));
  });

  describe("with the full catalog", () => {
    beforeEach(() => {
      mocks.findAwards.mockResolvedValue(MASTER_BADGES);
    });

    async function grantedNames() {
      const { grantedAwards } = await evaluateAndGrantAwards(10);
      return grantedAwards.map((award) => award.name);
    }

    it("never grants the retired night awards", async () => {
      storePireps("a".repeat(40));

      const names = await grantedNames();

      expect(names).toContain("Crossroads"); // 25 approved flights
      expect(names.filter((name) => NIGHT_AWARDS.includes(name))).toEqual([]);
    });

    it.each([
      ["20 approvals in a row", "a".repeat(20), true],
      ["a rejection between 19 and 19 approvals", `${"a".repeat(19)}r${"a".repeat(19)}`, false],
      ["a new run of 20 after a rejection", `${"a".repeat(5)}r${"a".repeat(20)}`, true],
      ["a run of 20 before a rejection", `${"a".repeat(20)}ra`, true],
      ["a PIREP still waiting for review as the 20th", `${"a".repeat(19)}p`, false],
      ["a PIREP still waiting for review in between", `${"a".repeat(10)}p${"a".repeat(10)}`, true],
    ])("Clean Record 20 with %s", async (_case, history, earned) => {
      storePireps(history);

      expect((await grantedNames()).includes("Clean Record 20")).toBe(earned);
      expect(mocks.findPireps.mock.calls[0][0].order).toEqual([["id", "ASC"]]);
    });

    it("counts only approved flights towards the other awards", async () => {
      storePireps("aaaarrpp");

      const names = await grantedNames();

      expect(names).toContain("First Light"); // 1 approved flight
      expect(names).not.toContain("Dawn Flight"); // 5 approved flights
    });
  });
});

describe("getPilotBadgesOverview", () => {
  beforeEach(() => {
    mocks.findPilot.mockReset().mockResolvedValue({ id: 10 });
    mocks.findPireps.mockReset().mockResolvedValue([
      {
        id: 1,
        departure: "ZGGG",
        arrival: "ZBAD",
        flighttime: 7200, // 2 hours
        date: "2026-05-01T10:00:00Z",
        status: 1,
        Aircraft: { id: 1, name: "Airbus A350-900" },
      },
    ]);
    mocks.findGrants.mockReset().mockResolvedValue([
      { awardid: 1, dateawarded: "2026-05-01" },
    ]);
    mocks.findAwards.mockReset().mockResolvedValue([
      {
        id: 1,
        name: "First Wings",
        category: "milestone",
        criteria: { type: "flights", threshold: 1 },
      },
      {
        id: 2,
        name: "Wings of Bronze",
        category: "milestone",
        criteria: { type: "hours", threshold: 5 },
      },
    ]);
  });

  it("returns overview with unlocked status and accurate progress for unearned badges", async () => {
    const overview = await getPilotBadgesOverview(10);

    expect(overview.totalAvailable).toBe(2);
    expect(overview.totalUnlocked).toBe(1);
    expect(overview.unlockPercentage).toBe(50);

    const firstBadge = overview.badges.find((b) => b.id === 1);
    expect(firstBadge?.isUnlocked).toBe(true);

    const secondBadge = overview.badges.find((b) => b.id === 2);
    expect(secondBadge?.isUnlocked).toBe(false);
    expect(secondBadge?.progress?.current).toBe(2);
    expect(secondBadge?.progress?.target).toBe(5);
    expect(secondBadge?.progress?.percentage).toBe(40);
  });

  it("hides the retired night awards from pilots who do not hold one", async () => {
    storePireps("a".repeat(40));
    mocks.findAwards.mockResolvedValue(MASTER_BADGES);
    mocks.findGrants.mockResolvedValue([]);

    const overview = await getPilotBadgesOverview(10);

    expect(overview.badges.filter((badge) => NIGHT_AWARDS.includes(badge.name))).toEqual([]);
    expect(overview.totalAvailable).toBe(MASTER_BADGES.length - NIGHT_AWARDS.length);
  });

  it("keeps a night award for the pilot who already holds it", async () => {
    const nightOwl = MASTER_BADGES.find((badge) => badge.name === "Night Owl Aviator")!;
    storePireps("a");
    mocks.findAwards.mockResolvedValue(MASTER_BADGES);
    mocks.findGrants.mockResolvedValue([{ awardid: nightOwl.id, dateawarded: "2026-11-01" }]);

    const overview = await getPilotBadgesOverview(10);

    const held = overview.badges.filter((badge) => NIGHT_AWARDS.includes(badge.name));
    expect(held).toEqual([
      expect.objectContaining({
        name: "Night Owl Aviator",
        isUnlocked: true,
        dateAwarded: "2026-11-01",
        progress: null,
      }),
    ]);
    expect(overview.totalUnlocked).toBe(1);
    expect(overview.totalAvailable).toBe(MASTER_BADGES.length - NIGHT_AWARDS.length + 1);
  });

  it("shows clean-record progress from the run the pilot is on now", async () => {
    storePireps(`${"a".repeat(15)}raaa`);
    mocks.findAwards.mockResolvedValue(MASTER_BADGES);
    mocks.findGrants.mockResolvedValue([]);

    const { badges } = await getPilotBadgesOverview(10);

    expect(badges.find((badge) => badge.name === "Clean Record 20")?.progress).toEqual({
      current: 3,
      target: 20,
      percentage: 15,
      unit: "flights",
      label: "3 / 20 approved in a row",
    });
  });
});
