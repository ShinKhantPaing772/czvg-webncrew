import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireCrewAuth: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/server-auth", () => ({ requireCrewAuth: mocks.requireCrewAuth }));
vi.mock("@/lib/database", () => ({ default: { query: mocks.query } }));

import { GET } from "./route";

const getRoute = () => GET(new Request("http://localhost/api/routes/5"), { params: Promise.resolve({ id: "5" }) });

describe("GET /api/routes/[id]", () => {
  beforeEach(() => {
    mocks.query.mockReset()
      .mockResolvedValueOnce([{ id: 5, fltnum: "CZ1", dep: "ZGGG", arr: "ZBAA", duration: 7200, notes: null, aircraft: [] }])
      .mockResolvedValueOnce([{ id: 9, date: "2026-12-01", flighttime: 7200, status: 1, aircraft_name: "A320", pilot_name: "Pilot", pilot_callsign: "China Southern 100VG" }]);
  });

  it("needs a signed-in crew member", async () => {
    mocks.requireCrewAuth.mockResolvedValue({ ok: false, response: NextResponse.json({ success: false }, { status: 401 }) });
    expect((await getRoute()).status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("lists only approved flights", async () => {
    mocks.requireCrewAuth.mockResolvedValue({ ok: true });
    const response = await getRoute();
    expect(response.status).toBe(200);
    expect((await response.json()).data.recentFlights).toHaveLength(1);
    expect(mocks.query.mock.calls[1][0]).toContain("p.status = 1");
  });
});
