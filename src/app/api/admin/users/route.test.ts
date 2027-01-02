import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findPilot: vi.fn(),
  findOnePilot: vi.fn(),
  updatePilot: vi.fn(),
  destroyPilot: vi.fn(),
  query: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

vi.mock("@/lib/server-auth", () => ({
  requirePermission: vi.fn().mockResolvedValue({
    ok: true,
    token: "token",
    user: { id: 1, email: "staff@example.com", permissions: ["users"] },
  }),
}));

vi.mock("@/lib/database", () => ({
  default: {
    query: mocks.query,
    transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/email", () => ({
  discordInviteEmail: vi.fn(),
  examGradeEmail: vi.fn(),
  getApplicantPortalUrl: vi.fn(),
  getCrewCenterUrl: vi.fn(),
  pilotApprovedEmail: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("@/lib/models", () => ({
  models: {
    Pilot: { findByPk: mocks.findPilot, findOne: mocks.findOnePilot },
    Application: { findOrCreate: vi.fn() },
  },
}));

import { DELETE, PUT } from "./route";

function updateRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/admin/users", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: 42, ...body }),
  });
}

function deleteRequest(id: number | string) {
  return new Request(`http://localhost/api/admin/users?id=${id}`, {
    method: "DELETE",
  });
}

describe("PUT /api/admin/users transfer hours", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const values: Record<string, unknown> = {
      id: 42,
      status: 1,
      callsign: "China Southern 142VG",
      email: "pilot@example.com",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
      destroy: mocks.destroyPilot,
    });
    mocks.findOnePilot.mockResolvedValue(null);
    mocks.updatePilot.mockResolvedValue(undefined);
    mocks.destroyPilot.mockResolvedValue(undefined);
    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback({}),
    );
  });

  it("saves transfer hours and flights", async () => {
    const response = await PUT(updateRequest({ transhours: 120, transflights: 35 }));
    const body = await response.json();

    expect(body.success).toBe(true);
    expect(mocks.updatePilot).toHaveBeenCalledWith({
      transhours: 120,
      transflights: 35,
    });
  });

  it.each([
    ["negative hours", { transhours: -1 }],
    ["fractional hours", { transhours: 2.5 }],
    ["text flights", { transflights: "lots" }],
    ["more than 100,000 hours", { transhours: 400_000_000 }],
  ])("rejects %s without saving", async (_case, fields) => {
    const response = await PUT(updateRequest(fields));

    expect(response.status).toBe(400);
    expect(mocks.findPilot).not.toHaveBeenCalled();
    expect(mocks.updatePilot).not.toHaveBeenCalled();
  });

  it("releases the pilot's callsign when rejecting an application", async () => {
    const values: Record<string, unknown> = {
      id: 42,
      status: 0,
      callsign: "China Southern 142VG",
      email: "applicant@example.com",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
    });

    const response = await PUT(
      updateRequest({ status: 2, notes: "Failed check" }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mocks.updatePilot).toHaveBeenCalledWith({
      status: 2,
      notes: "Failed check",
      callsign: "",
    });
  });

  it("allows editing a rejected user without requiring a callsign", async () => {
    const values: Record<string, unknown> = {
      id: 42,
      status: 2,
      callsign: "",
      email: "rejected@example.com",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
    });

    const response = await PUT(
      updateRequest({
        name: "Updated Name",
        email: "rejected@example.com",
        callsign: "",
        status: 2,
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mocks.updatePilot).toHaveBeenCalledWith({
      name: "Updated Name",
      email: "rejected@example.com",
      status: 2,
      callsign: "",
    });
  });

  it("assigns a fresh callsign when restoring a rejected user with no callsign", async () => {
    const values: Record<string, unknown> = {
      id: 42,
      status: 2,
      callsign: "",
      email: "restored@example.com",
      name: "Restored Pilot",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
    });

    const response = await PUT(updateRequest({ status: 1 }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mocks.updatePilot).toHaveBeenCalledWith({
      status: 1,
      callsign: expect.stringMatching(/^China Southern \d{3}VG$/),
    });
  });
});

describe("DELETE /api/admin/users", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updatePilot.mockResolvedValue(undefined);
    mocks.destroyPilot.mockResolvedValue(undefined);
    mocks.query.mockResolvedValue([
      {
        pirep_count: 0,
        comment_count: 0,
        captain_flight_count: 0,
        member_flight_count: 0,
        connection_count: 0,
      },
    ]);
    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback({}),
    );
  });

  it("blocks deleting your own account", async () => {
    const response = await DELETE(deleteRequest(1));
    expect(response.status).toBe(400);
    expect(mocks.findPilot).not.toHaveBeenCalled();
  });

  it("only allows deleting rejected accounts", async () => {
    const values: Record<string, unknown> = {
      id: 42,
      status: 0,
      callsign: "China Southern 142VG",
      email: "pending@example.com",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      destroy: mocks.destroyPilot,
    });

    const response = await DELETE(deleteRequest(42));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.message).toMatch(/Only rejected accounts/i);
    expect(mocks.destroyPilot).not.toHaveBeenCalled();
  });

  it("deletes a rejected applicant and cleans up dependent records in a transaction", async () => {
    const values: Record<string, unknown> = {
      id: 42,
      status: 2,
      callsign: "China Southern 142VG",
      email: "rejected@example.com",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
      destroy: mocks.destroyPilot,
    });

    const response = await DELETE(deleteRequest(42));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, deletedId: 42 });
    expect(mocks.destroyPilot).toHaveBeenCalledTimes(1);
    expect(
      mocks.query.mock.calls.some(([sql]) =>
        String(sql).includes("DELETE FROM applications WHERE pilotid = ?"),
      ),
    ).toBe(true);
    expect(
      mocks.query.mock.calls.some(([sql]) =>
        String(sql).includes('DELETE FROM tokens WHERE "pilotId" = ?'),
      ),
    ).toBe(true);
  });

  it("blocks deleting a rejected account with flight history while still releasing any legacy callsign", async () => {
    const values: Record<string, unknown> = {
      id: 42,
      status: 2,
      callsign: "China Southern 142VG",
      email: "former@example.com",
    };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
      destroy: mocks.destroyPilot,
    });
    mocks.query.mockResolvedValueOnce([
      {
        pirep_count: 3,
        comment_count: 0,
        captain_flight_count: 0,
        member_flight_count: 0,
        connection_count: 0,
      },
    ]);

    const response = await DELETE(deleteRequest(42));
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.success).toBe(false);
    expect(mocks.updatePilot).toHaveBeenCalledWith(
      { callsign: "" },
      expect.objectContaining({ transaction: expect.anything() }),
    );
    expect(mocks.destroyPilot).not.toHaveBeenCalled();
  });
});
