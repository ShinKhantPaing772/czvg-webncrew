import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCached: vi.fn(),
  setCached: vi.fn(),
  deleteCached: vi.fn(),
}));

vi.mock("../utils/if-cache", () => ({
  getCached: mocks.getCached,
  setCached: mocks.setCached,
  deleteCached: mocks.deleteCached,
}));

import { requestInfiniteFlight } from "./client";

describe("requestInfiniteFlight", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("IF_API", "test-key");
    mocks.setCached.mockResolvedValue(undefined);
    mocks.deleteCached.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    globalThis.fetch = originalFetch;
  });

  it("does not coalesce a forceRefresh request into an in-flight cached read", async () => {
    let resolveCache!: (value: unknown) => void;
    mocks.getCached.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCache = resolve;
        }),
    );

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ errorCode: 0, result: { fuelUsedKg: 15000 } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const cachedPromise = requestInfiniteFlight<{ fuelUsedKg: number }>({
      path: "/users/u1/flights/f1",
      cacheKey: "if-user-flight-u1-f1",
      ttlSeconds: 15,
      isValidResult: (v): v is { fuelUsedKg: number } =>
        Boolean(v) && typeof v === "object",
    });

    const freshPromise = requestInfiniteFlight<{ fuelUsedKg: number }>({
      path: "/users/u1/flights/f1",
      cacheKey: "if-user-flight-u1-f1",
      ttlSeconds: 15,
      forceRefresh: true,
      isValidResult: (v): v is { fuelUsedKg: number } =>
        Boolean(v) && typeof v === "object",
    });

    const fresh = await freshPromise;
    expect(fresh.cacheStatus).toBe("MISS");
    expect(fresh.data.result.fuelUsedKg).toBe(15000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveCache({ errorCode: 0, result: { fuelUsedKg: 5000 } });
    const cached = await cachedPromise;
    expect(cached.cacheStatus).toBe("HIT");
    expect(cached.data.result.fuelUsedKg).toBe(5000);
  });
});
