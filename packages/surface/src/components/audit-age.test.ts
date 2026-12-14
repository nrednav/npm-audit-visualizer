import { describe, expect, it } from "vitest";
import { describeAge } from "./audit-age";

const NOW = new Date("2026-11-29T12:00:00.000Z");
const at = (iso: string) => describeAge(iso, NOW);

describe("describeAge", () => {
  it("names the units it counted and the origin it counted from", () => {
    expect(at("2026-11-29T11:30:00.000Z")).toBe(
      "30 minutes since the supplied audit time",
    );
    expect(at("2026-11-29T08:00:00.000Z")).toBe(
      "4 hours since the supplied audit time",
    );
    expect(at("2026-11-26T12:00:00.000Z")).toBe(
      "3 days since the supplied audit time",
    );
  });

  it("keeps a single unit singular", () => {
    expect(at("2026-11-29T11:59:30.000Z")).toBe(
      "less than a minute since the supplied audit time",
    );
    expect(at("2026-11-29T11:58:00.000Z")).toBe(
      "2 minutes since the supplied audit time",
    );
    expect(at("2026-11-29T11:00:00.000Z")).toBe(
      "1 hour since the supplied audit time",
    );
    expect(at("2026-11-28T12:00:00.000Z")).toBe(
      "1 day since the supplied audit time",
    );
  });

  it("states a future timestamp as a future timestamp, not as a negative age", () => {
    expect(at("2026-11-30T12:00:00.000Z")).toBe(
      "the supplied audit time is in the future",
    );
    expect(at("2026-11-30T12:00:00.000Z")).not.toContain("-");
  });

  it("returns nothing when there is no time to measure from", () => {
    expect(at("not a time")).toBeNull();
  });
});
