import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/utils/auth", () => ({
  getToken: () => "test-token",
}));

import { authFetch, clearApiCache } from "./api";

describe("authFetch", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearApiCache();
    vi.stubEnv("NODE_ENV", "production");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    globalThis.fetch = originalFetch;
  });

  it("caches regular GET requests within TTL", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ count: fetchMock.mock.calls.length }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await (await authFetch("/api/test-cache")).json();
    const second = await (await authFetch("/api/test-cache")).json();

    expect(first.count).toBe(1);
    expect(second.count).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("bypasses client GET cache when cache: no-store is specified", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ count: fetchMock.mock.calls.length }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await (
      await authFetch("/api/acars/current-flight?pilotId=1&refresh=true", {
        cache: "no-store",
      })
    ).json();
    const second = await (
      await authFetch("/api/acars/current-flight?pilotId=1&refresh=true", {
        cache: "no-store",
      })
    ).json();

    expect(first.count).toBe(1);
    expect(second.count).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
