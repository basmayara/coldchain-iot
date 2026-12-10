import { describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest, buildUrl, tokenStore } from "../lib/api";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("api client", () => {
  it("builds URLs and skips empty params", () => {
    expect(buildUrl("/devices/", { page_size: 10, q: "", x: undefined })).toBe("/api/v1/devices/?page_size=10");
  });

  it("sends the bearer token", async () => {
    tokenStore.set("abc", "def");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { ok: true }));
    await apiRequest("/devices/");
    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer abc");
  });

  it("refreshes the access token once on 401", async () => {
    tokenStore.set("expired", "refresh-token");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(401, { detail: "expired" }))
      .mockResolvedValueOnce(jsonResponse(200, { access: "fresh" }))
      .mockResolvedValueOnce(jsonResponse(200, { results: [] }));
    await expect(apiRequest("/devices/")).resolves.toEqual({ results: [] });
    expect(tokenStore.access).toBe("fresh");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("raises ApiError with the server message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(403, { detail: "Admin role required." }));
    await expect(apiRequest("/users/")).rejects.toMatchObject({ status: 403, message: "Admin role required." });
  });

  it("reports network failures", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(apiRequest("/devices/")).rejects.toBeInstanceOf(ApiError);
  });
});
