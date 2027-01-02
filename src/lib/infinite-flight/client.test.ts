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

  const flight = { errorCode: 0, result: { fuelUsedKg: 15000 } };
  const ask = () =>
    requestInfiniteFlight<{ fuelUsedKg: number }>({
      path: "/users/u1/flights/f1",
      cacheKey: "if-user-flight-u1-f1",
      ttlSeconds: 300,
      isValidResult: (v): v is { fuelUsedKg: number } =>
        Boolean(v) && typeof v === "object",
    });

  function reply(response: () => Response) {
    const fetchMock = vi.fn(async () => response());
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it("returns a stored answer without asking again", async () => {
    mocks.getCached.mockResolvedValue(flight);
    const fetchMock = reply(() => Response.json(flight));

    expect(await ask()).toEqual({ data: flight, cacheStatus: "HIT" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks once for two callers at the same time", async () => {
    mocks.getCached.mockResolvedValue(null);
    const fetchMock = reply(() => Response.json(flight));

    const [first, second] = await Promise.all([ask(), ask()]);

    expect(first).toEqual({ data: flight, cacheStatus: "MISS" });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an error code", () => Response.json({ errorCode: 6, result: null })],
    ["HTTP 404", () => new Response("Not Found", { status: 404 })],
  ])("stores a flight that was not found, answered with %s", async (_name, response) => {
    mocks.getCached.mockResolvedValue(null);
    reply(response);

    await expect(ask()).rejects.toMatchObject({ status: 404 });
    const [key, stored, ttlSeconds] = mocks.setCached.mock.calls[0];
    expect([key, ttlSeconds]).toEqual(["if-user-flight-u1-f1", 300]);

    mocks.getCached.mockResolvedValue(stored);
    const fetchMock = reply(() => Response.json(flight));
    await expect(ask()).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([429, 500])("does not store a failure (HTTP %i)", async (status) => {
    mocks.getCached.mockResolvedValue(null);
    reply(() => new Response("", { status }));

    await expect(ask()).rejects.toMatchObject({ status: status === 429 ? 429 : 502 });
    expect(mocks.setCached).not.toHaveBeenCalled();
  });
});
