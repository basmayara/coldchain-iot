import { describe, expect, it } from "vitest";
import { asArray, totalCount } from "../lib/array";
import { fmtNumber, timeAgo } from "../lib/format";

describe("asArray", () => {
  it("returns arrays unchanged", () => {
    expect(asArray([1, 2])).toEqual([1, 2]);
  });
  it("unwraps paginated responses", () => {
    expect(asArray({ count: 2, results: ["a", "b"] })).toEqual(["a", "b"]);
  });
  it("never returns undefined", () => {
    for (const value of [undefined, null, {}, { results: null }, "oops", 42, { detail: "error" }]) {
      expect(asArray(value)).toEqual([]);
    }
  });
  it("counts paginated and plain responses", () => {
    expect(totalCount({ count: 10, results: [1] })).toBe(10);
    expect(totalCount([1, 2, 3])).toBe(3);
    expect(totalCount(undefined)).toBe(0);
  });
});

describe("format helpers", () => {
  it("formats numbers defensively", () => {
    expect(fmtNumber(4.26, 1, " °C")).toBe("4.3 °C");
    expect(fmtNumber(null)).toBe("—");
    expect(fmtNumber(undefined)).toBe("—");
  });
  it("formats relative time", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    expect(timeAgo("2026-01-01T11:59:30Z", now)).toBe("30s ago");
    expect(timeAgo("2026-01-01T11:00:00Z", now)).toBe("1 h ago");
    expect(timeAgo(null, now)).toBe("never");
  });
});
