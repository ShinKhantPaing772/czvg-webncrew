import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  evaluateAndGrantAwards: vi.fn(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (callback: () => unknown) => { mocks.afterCallbacks.push(callback); },
}));
vi.mock("@/lib/server-auth", () => ({
  requirePermission: async () => ({ ok: true, user: { id: 1, permissions: ["pireps"] } }),
}));
vi.mock("@/lib/awards/evaluator", () => ({ evaluateAndGrantAwards: mocks.evaluateAndGrantAwards }));

import sequelize from "@/lib/database";
import { models } from "@/lib/models";
import { PUT } from "./route";

const review = async (status: number) => {
  const response = await PUT(new Request("http://localhost/api/admin/pireps", {
    method: "PUT", body: JSON.stringify({ id: 5, status }),
  }));
  await Promise.all(mocks.afterCallbacks.map((callback) => callback()));
  return response;
};

describe("reviewing a PIREP", () => {
  beforeEach(() => {
    mocks.afterCallbacks.length = 0;
    mocks.evaluateAndGrantAwards.mockReset().mockResolvedValue({ grantedAwards: [], allAwardIds: [] });
    // A real model instance, so the test sees the names the associations really have.
    const pirep = models.Pirep.build(
      { id: 5, pilotid: 9, flighttime: 7200, status: 0, Pilot: { id: 9, callsign: "CZVG009" } } as never,
      { include: [{ model: models.Pilot, as: "Pilot" }], isNewRecord: false },
    );
    vi.spyOn(models.Pirep, "findByPk").mockResolvedValue(pirep);
    vi.spyOn(pirep, "update").mockImplementation(async (values) => pirep.set(values as never));
    vi.spyOn(sequelize, "transaction").mockImplementation(
      (async (run: (transaction: unknown) => unknown) => run({ LOCK: { UPDATE: "UPDATE" } })) as never,
    );
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("checks the pilot's awards after approving", async () => {
    const response = await review(1);
    expect(response.status).toBe(200);
    expect(mocks.evaluateAndGrantAwards).toHaveBeenCalledExactlyOnceWith(9);
  });

  it("does not check awards after rejecting", async () => {
    const response = await review(2);
    expect(response.status).toBe(200);
    expect(mocks.evaluateAndGrantAwards).not.toHaveBeenCalled();
  });
});
