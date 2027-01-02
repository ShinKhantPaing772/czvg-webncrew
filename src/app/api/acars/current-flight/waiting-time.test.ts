import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const stored = vi.hoisted(() => new Map<string, { data: unknown; expiresAt: number }>());

vi.mock("@/lib/utils/if-cache", () => ({
  getCached: async (key: string) => {
    const entry = stored.get(key);
    return entry && entry.expiresAt > Date.now() ? entry.data : null;
  },
  setCached: async (key: string, data: unknown, ttlSeconds: number) => {
    stored.set(key, { data, expiresAt: Date.now() + ttlSeconds * 1000 });
  },
  deleteCached: async (key: string) => { stored.delete(key); },
}));
vi.mock("@/lib/server-auth", () => ({
  requireCrewAuth: async () => ({ ok: true, user: { id: 1, permissions: [] } }),
  hasPermission: () => false,
}));
vi.mock("@/lib/models", () => ({
  models: {
    Pilot: { findByPk: async () => ({ id: 1, ifc: "TestPilot", ifuserid: USER_ID }) },
    Aircraft: { findAll: async () => [] },
  },
}));

import { GET } from "./route";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const FLIGHT_ID = "22222222-2222-2222-2222-222222222222";
const SERVERS = [1, 2, 3].map((n) => `00000000-0000-0000-0000-00000000000${n}`);

/** The minimum seconds between two requests, from .github/llms.txt. */
function waitingTime(path: string) {
  if (path.startsWith("/users/")) return 5 * 60;
  return path === "/sessions" ? 10 * 60 : 15;
}

const answer = (result: unknown) => Response.json({ errorCode: 0, result });
const missing = {
  "an error code": () => Response.json({ errorCode: 6, result: null }),
  "HTTP 404": () => new Response("Not Found", { status: 404 }),
};

describe("the waiting times of Infinite Flight, for a pilot who keeps importing", () => {
  let requests: Array<{ path: string; at: number }>;

  function infiniteFlight(reply: (path: string) => Response) {
    requests = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const path = new URL(url).pathname.replace("/public/v2", "");
      requests.push({ path, at: Date.now() });
      return path === "/sessions" ? answer(SERVERS.map((id) => ({ id }))) : reply(path);
    }));
  }

  async function click() {
    const before = requests.length;
    // Tabs opened before the waiting times were enforced still send "refresh".
    const response = await GET(
      new NextRequest("http://localhost/api/acars/current-flight?pilotId=1&refresh=true"),
    );
    return { status: response.status, requests: requests.length - before };
  }

  async function clickEveryFiveSecondsFor(minutes: number) {
    for (let seconds = 0; seconds < minutes * 60; seconds += 5) {
      await click();
      vi.advanceTimersByTime(5000);
    }
  }

  function askedTooSoon() {
    const last = new Map<string, number>();
    return requests.flatMap(({ path, at }) => {
      const seconds = (at - (last.get(path) ?? -Infinity)) / 1000;
      last.set(path, at);
      return seconds < waitingTime(path) ? [`${path} after ${seconds} s`] : [];
    });
  }

  beforeEach(() => {
    stored.clear();
    vi.stubEnv("IF_API", "test-key");
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T12:00:00Z") });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("holds after landing, and the first click still asks for everything", async () => {
    const flight = {
      id: FLIGHT_ID, userId: USER_ID, created: "2026-12-31T10:00:00Z",
      originAirport: "ZGGG", destinationAirport: "ZBAA", totalTime: 100, fuelUsedKg: 9000,
    };
    infiniteFlight((path) => {
      if (path.endsWith(`/users/${USER_ID}/flights`)) return answer({ data: [flight] });
      return answer(path.startsWith("/users/") ? flight : []);
    });

    expect(await click()).toEqual({ status: 200, requests: 6 });
    expect(await click()).toEqual({ status: 200, requests: 0 });
    await clickEveryFiveSecondsFor(11);
    expect(askedTooSoon()).toEqual([]);
  });

  it.each(Object.entries(missing))(
    "holds during a flight without a plan or logbook entry, answered with %s",
    async (_name, notFound) => {
      infiniteFlight((path) => {
        if (path === `/sessions/${SERVERS[1]}/flights`) {
          return answer([{ flightId: FLIGHT_ID, userId: USER_ID, speed: 450, isConnected: true }]);
        }
        if (path.endsWith(`/users/${USER_ID}/flights`)) return answer({ data: [] });
        return path.includes(FLIGHT_ID) ? notFound() : answer([]);
      });

      expect((await click()).status).toBe(200);
      expect(await click()).toEqual({ status: 200, requests: 0 });
      await clickEveryFiveSecondsFor(11);
      expect(askedTooSoon()).toEqual([]);
    },
  );
});
