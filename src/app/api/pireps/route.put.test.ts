import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireCrewAuth: vi.fn(),
  canPilotUseAircraft: vi.fn(),
  findAircraft: vi.fn(),
  findPirep: vi.fn(),
  findDuplicatePirep: vi.fn(),
  findMultiplier: vi.fn(),
  findComments: vi.fn(),
  createComment: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/server-auth", () => ({
  requireCrewAuth: mocks.requireCrewAuth,
}));

vi.mock("@/lib/aircraft-eligibility", () => ({
  canPilotUseAircraft: mocks.canPilotUseAircraft,
}));

vi.mock("@/lib/database", () => ({
  default: { transaction: mocks.transaction },
}));

vi.mock("@/lib/models", () => ({
  models: {
    Aircraft: { findOne: mocks.findAircraft },
    Multiplier: { findOne: mocks.findMultiplier },
    Rank: { findByPk: vi.fn() },
    Pirep: {
      findByPk: mocks.findPirep,
      findOne: mocks.findDuplicatePirep,
    },
    PirepComment: {
      findAll: mocks.findComments,
      create: mocks.createComment,
    },
  },
}));

import { PUT } from "./route";

function pirepRecord(overrides: Record<string, unknown> = {}) {
  const record = {
    id: 99,
    pilotid: 42,
    aircraftid: 7,
    status: 0,
    update: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return record;
}

function putRequest(body: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/pireps", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: 99,
      flightnum: "CSN3101",
      departure: "zggg",
      arrival: "ZBAA",
      flightTime: "03:05",
      date: "2026-12-20",
      aircraftId: 7,
      fuelUsed: "12000",
      multi: "",
      notes: "Corrected arrival fuel",
      ...body,
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCrewAuth.mockResolvedValue({
    ok: true,
    user: { id: 42, permissions: [] },
  });
  mocks.canPilotUseAircraft.mockResolvedValue(true);
  mocks.findAircraft.mockResolvedValue({ id: 7, rankreq: 1, awardreq: null });
  mocks.findDuplicatePirep.mockResolvedValue(null);
  mocks.findMultiplier.mockResolvedValue(null);
  mocks.findComments.mockResolvedValue([
    { userid: 42, content: "Original note", update: vi.fn() },
  ]);
  mocks.transaction.mockImplementation(async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }),
  );
});

describe("PUT /api/pireps", () => {
  it("lets the filing pilot update a pending PIREP", async () => {
    const pending = pirepRecord();
    mocks.findPirep.mockResolvedValue(pending);

    const response = await PUT(putRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.pirep.id).toBe(99);
    expect(pending.update).toHaveBeenCalledWith(
      expect.objectContaining({
        flightnum: "CSN3101",
        departure: "ZGGG",
        arrival: "ZBAA",
        aircraftid: 7,
        flighttime: 3 * 3600 + 5 * 60,
      }),
      expect.anything(),
    );
  });

  it("blocks edits after the PIREP has been reviewed", async () => {
    mocks.findPirep.mockResolvedValue(pirepRecord({ status: 1 }));

    const response = await PUT(putRequest());

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "This PIREP can only be edited before review",
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects edits to another pilot's PIREP", async () => {
    mocks.findPirep.mockResolvedValue(pirepRecord({ pilotid: 7 }));

    const response = await PUT(putRequest());

    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
