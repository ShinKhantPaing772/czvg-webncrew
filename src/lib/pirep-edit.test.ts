import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMultiplier: vi.fn(),
}));

vi.mock("@/lib/models", () => ({
  models: {
    Multiplier: { findOne: mocks.findMultiplier },
  },
}));

import { originalBlockSeconds, originalPirepNotes, pirepEditFields } from "./pirep-edit";

beforeEach(() => {
  mocks.findMultiplier.mockReset();
});

describe("pending PIREP edit helpers", () => {
  it("keeps stored time when no multiplier was applied", async () => {
    expect(await originalBlockSeconds(6300, "None")).toBe(6300);
    expect(mocks.findMultiplier).not.toHaveBeenCalled();
  });

  it("reverses credited time back to the submitted block time", async () => {
    mocks.findMultiplier.mockResolvedValue({ code: 12, multiplier: 1.5, name: "Event" });
    expect(await originalBlockSeconds(5400, "Event")).toBe(3600);
    expect(await pirepEditFields({
      flighttime: 5400,
      multi: "Event",
      comments: [{ userid: 42, content: "Night arrival" }],
      pilotId: 42,
    })).toEqual({
      originalFlightTime: "01:00",
      multiplierCode: "12",
      editNotes: "Night arrival",
    });
  });

  it("uses the first comment as notes only when the filing pilot wrote it", () => {
    expect(originalPirepNotes([{ userid: 42, content: "Mine" }], 42)).toBe("Mine");
    expect(originalPirepNotes([{ userid: 1, content: "Staff" }], 42)).toBe("");
  });
});
