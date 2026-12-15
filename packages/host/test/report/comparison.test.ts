import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  acquireComparison,
  compareReports,
  comparisonLabelOf,
} from "../../src/report/comparison.js";
import { digestOf } from "../../src/report/identity.js";
import { auditReportOf } from "../verification-fixtures.js";

const GHSA = "https://github.com/advisories/GHSA-aaaa-bbbb-cccc";
const GHSA_TWO = "https://github.com/advisories/GHSA-dddd-eeee-ffff";
const GHSA_THREE = "https://github.com/advisories/GHSA-gggg-hhhh-iiii";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const file = async (name: string, content: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "nav-comparison-"));
  dirs.push(dir);
  const filePath = join(dir, name);
  await writeFile(filePath, content, "utf8");
  return filePath;
};

describe("comparing two reports", () => {
  it("classifies new, persistent, and no-longer-reported findings", () => {
    const previous = auditReportOf([
      { key: "kept", advisories: [{ url: GHSA }] },
      { key: "gone", advisories: [{ url: GHSA_TWO }] },
    ]);
    const current = auditReportOf([
      { key: "kept", advisories: [{ url: GHSA }] },
      { key: "fresh", advisories: [{ url: GHSA_THREE }] },
    ]);
    const comparison = compareReports(
      current,
      previous,
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );
    const byKey = Object.fromEntries(
      comparison.entries.map((entry) => [entry.key, entry]),
    );

    expect(byKey.kept?.classification).toBe("persistent");
    expect(byKey.gone?.classification).toBe("no-longer-reported");
    expect(byKey.fresh?.classification).toBe("new");
    expect(byKey.gone?.current).toBeNull();
    expect(byKey.fresh?.previous).toBeNull();
    expect(comparison.counts).toEqual({
      new: 1,
      persistent: 1,
      noLongerReported: 1,
    });
  });

  it("keeps a renamed package as a no-longer-reported finding plus a new finding", () => {
    const previous = auditReportOf([
      {
        key: "old-package",
        name: "old-package",
        advisories: [{ url: GHSA, source: 11 }],
      },
    ]);
    const current = auditReportOf([
      {
        key: "new-package",
        name: "new-package",
        advisories: [{ url: GHSA, source: 11 }],
      },
    ]);
    const comparison = compareReports(
      current,
      previous,
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );

    expect(comparison.counts).toEqual({
      new: 1,
      persistent: 0,
      noLongerReported: 1,
    });

    for (const entry of comparison.entries) {
      expect(entry.classification).not.toBe("persistent");
      expect(entry.flags).toContain("advisory-identity-appears-elsewhere");
      expect(entry.relatedKeys).toEqual([
        entry.key === "old-package" ? "new-package" : "old-package",
      ]);
    }
  });

  it("marks a rescoped finding without changing its classification", () => {
    const previous = auditReportOf([
      { key: "lodash", range: "<4.17.20", advisories: [{ url: GHSA }] },
    ]);
    const current = auditReportOf([
      { key: "lodash", range: "<4.17.21", advisories: [{ url: GHSA }] },
    ]);
    const comparison = compareReports(
      current,
      previous,
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );
    const entry = comparison.entries[0];

    expect(entry?.classification).toBe("persistent");
    expect(entry?.flags).toContain("range-changed");
    expect(entry?.previous?.range).toBe("<4.17.20");
    expect(entry?.current?.range).toBe("<4.17.21");
  });

  it("keeps every advisory of a multi-advisory finding and flags a changed set", () => {
    const previous = auditReportOf([
      {
        key: "multi",
        advisories: [
          { url: GHSA, source: 1 },
          { url: GHSA_TWO, source: 2 },
        ],
      },
    ]);
    const current = auditReportOf([
      { key: "multi", advisories: [{ url: GHSA, source: 1 }] },
    ]);
    const comparison = compareReports(
      current,
      previous,
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );
    const entry = comparison.entries[0];

    expect(entry?.previous?.advisories).toEqual([
      "GHSA-AAAA-BBBB-CCCC",
      "GHSA-DDDD-EEEE-FFFF",
    ]);
    expect(entry?.current?.advisories).toEqual(["GHSA-AAAA-BBBB-CCCC"]);
    expect(entry?.flags).toContain("advisory-identity-changed");
  });

  it("names other findings that carry the same advisory identity", () => {
    const current = auditReportOf([
      { key: "left", advisories: [{ url: GHSA, source: 7 }] },
      { key: "right", advisories: [{ url: GHSA, source: 7 }] },
    ]);
    const comparison = compareReports(
      current,
      auditReportOf([]),
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );

    expect(
      comparison.entries.find((entry) => entry.key === "left")?.relatedKeys,
    ).toEqual(["right"]);
    expect(
      comparison.entries.find((entry) => entry.key === "right")?.relatedKeys,
    ).toEqual(["left"]);
  });

  it("states the comparison limits and never calls a missing finding fixed", () => {
    const comparison = compareReports(
      auditReportOf([]),
      auditReportOf([{ key: "gone", advisories: [{ url: GHSA }] }]),
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );
    const text = comparison.limitations.join(" ");

    expect(text).toContain("severity threshold");
    expect(text).toContain("dependency scope");
    expect(text).toContain("renamed package");
    expect(text).toContain("called fixed");
    expect(comparison.entries[0]?.classification).toBe("no-longer-reported");
  });

  it("reports every finding as persistent when the two reports are identical", () => {
    const report = auditReportOf([
      { key: "same", advisories: [{ url: GHSA }] },
    ]);
    const comparison = compareReports(
      report,
      report,
      "previous.json",
      `sha256:${"b".repeat(64)}`,
    );

    expect(comparison.counts).toEqual({
      new: 0,
      persistent: 1,
      noLongerReported: 0,
    });
  });
});

describe("acquiring the previous report", () => {
  it("returns null evidence when no previous report is supplied", async () => {
    const current = auditReportOf([]);
    const outcome = await acquireComparison(null, current);

    expect(outcome).toEqual({
      evidence: null,
      previousDigest: null,
      warning: null,
    });
  });

  it("compares a readable previous report and returns its digest", async () => {
    const current = auditReportOf([]);
    const previous = auditReportOf([
      { key: "gone", advisories: [{ url: GHSA }] },
    ]);
    const text = JSON.stringify(previous);
    const path = await file("previous.json", text);
    const outcome = await acquireComparison(path, current);

    expect(outcome.warning).toBeNull();
    expect(outcome.previousDigest).toBe(digestOf(Buffer.from(text, "utf8")));
    expect(outcome.evidence?.status).toBe("available");
    expect(
      outcome.evidence?.status === "available" &&
        outcome.evidence.previousLabel,
    ).toBe("previous.json");
    expect(
      outcome.evidence?.status === "available" &&
        outcome.evidence.entries[0]?.classification,
    ).toBe("no-longer-reported");
  });

  it("names a missing previous report and leaves no digest to bind", async () => {
    const path = join(tmpdir(), "nav-absent-previous-report.json");
    const outcome = await acquireComparison(path, auditReportOf([]));

    expect(outcome.previousDigest).toBeNull();
    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") {
      return;
    }

    expect(outcome.evidence.failure.kind).toBe("missing");
    expect(outcome.evidence.artifactLabel).toBe(
      "nav-absent-previous-report.json",
    );
    expect(outcome.evidence.failure.detail).toContain(
      "No file exists at nav-absent-previous-report.json.",
    );
    expect(outcome.warning).toContain("Comparison evidence is unavailable.");
    expect(JSON.stringify(outcome)).not.toContain(tmpdir());
  });

  it("names invalid JSON and a non-report as unavailable", async () => {
    const broken = await file("broken.json", "{");
    const notReport = await file(
      "other.json",
      JSON.stringify({
        auditReportVersion: 2,
        vulnerabilities: {},
        metadata: {},
      }),
    );
    const future = await file(
      "future.json",
      JSON.stringify({
        auditReportVersion: 3,
        vulnerabilities: {},
        metadata: {},
      }),
    );

    const brokenOutcome = await acquireComparison(broken, auditReportOf([]));
    const notReportOutcome = await acquireComparison(
      notReport,
      auditReportOf([]),
    );
    const futureOutcome = await acquireComparison(future, auditReportOf([]));

    expect(
      brokenOutcome.evidence?.status === "unavailable" &&
        brokenOutcome.evidence.failure.kind,
    ).toBe("not-json");
    expect(
      notReportOutcome.evidence?.status === "unavailable" &&
        notReportOutcome.evidence.failure.kind,
    ).toBe("not-a-report");
    expect(
      futureOutcome.evidence?.status === "unavailable" &&
        futureOutcome.evidence.failure.kind,
    ).toBe("unsupported-version");
  });

  it("rejects a previous report above the byte cap", async () => {
    const current = auditReportOf([]);
    const report = auditReportOf([]);
    const padded = { ...report, padding: "x".repeat(1_048_577) };
    const path = await file("large.json", JSON.stringify(padded));
    const outcome = await acquireComparison(path, current);

    expect(outcome.previousDigest).toBeNull();
    expect(outcome.evidence?.status).toBe("unavailable");
    expect(
      outcome.evidence?.status === "unavailable" &&
        outcome.evidence.failure.kind,
    ).toBe("unreadable");
  });

  it("falls back to a generic label for an unsafe basename", () => {
    expect(comparisonLabelOf(`/${"x".repeat(130)}.json`)).toBe(
      "previous report",
    );
  });
});
