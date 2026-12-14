import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  LIFECYCLE_LIMITS,
  LIFECYCLE_SCHEMA_VERSION,
  type Lifecycle,
  LifecycleSchema,
} from "@npm-audit-visualizer/contract";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLifecycle,
  artifactLabelOf,
  readLifecycle,
} from "../../src/report/lifecycle.js";
import {
  alignLifecycle,
  COMPARISON_BUDGET,
} from "../../src/report/lifecycle-align.js";
import { relateRanges } from "../../src/report/range-relation.js";

const DIGEST = "sha256:" + "4".repeat(64);

const record = (overrides: Partial<Lifecycle["records"][number]> = {}) => ({
  name: "left-pad",
  range: ">=1.0.0 <2.0.0",
  state: "deprecated" as const,
  message: "Use padStart instead.",
  source: "https://registry.npmjs.org/left-pad",
  ...overrides,
});

const artifactOf = (overrides: Partial<Lifecycle> = {}): Lifecycle =>
  LifecycleSchema.parse({
    schemaVersion: LIFECYCLE_SCHEMA_VERSION,
    reportDigest: DIGEST,
    producer: { name: "registry-scrape", version: "1.0.0" },
    observedAt: "2026-12-01T00:00:00Z",
    packagesExamined: ["left-pad"],
    records: [record()],
    ...overrides,
  });

const finding = (
  overrides: Partial<{ id: string; name: string; range: string }> = {},
) => ({
  id: "F1",
  name: "left-pad",
  range: ">=1.0.0 <2.0.0",
  ...overrides,
});

describe("relateRanges", () => {
  it("calls an equal range covering", () => {
    expect(relateRanges(">=1.0.0 <2.0.0", ">=1.0.0 <2.0.0")).toBe("covers");
  });

  it("calls a wider record range covering", () => {
    expect(relateRanges("^6.0.0", "<7.0.0")).toBe("covers");
  });

  it("calls an overlapping record range an overlap, not a cover", () => {
    expect(relateRanges("^6.0.0", ">=6.5.0")).toBe("overlap");
    expect(relateRanges("<6.12.3", ">=6")).toBe("overlap");
  });

  it("calls ranges with no shared version disjoint", () => {
    expect(relateRanges("^6.0.0", "^7.0.0")).toBe("disjoint");
  });

  it("calls unparseable syntax unknown rather than guessing", () => {
    expect(relateRanges("not a range", ">=1.0.0")).toBe("unknown");
    expect(relateRanges(">=1.0.0", "???")).toBe("unknown");
  });

  it("refuses an empty range instead of reading it as any version", () => {
    expect(relateRanges("", "*")).toBe("unknown");
    expect(relateRanges("*", "  ")).toBe("unknown");
  });
});

describe("alignLifecycle", () => {
  it("gives a finding one certain record when the record covers it", () => {
    const result = alignLifecycle(
      [finding({ range: "^6.0.0" })],
      artifactOf({ records: [record({ range: "<7.0.0" })] }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.F1).toEqual({
      state: "certain",
      record: 0,
    });
    expect(result.alignment.unmatchedRecords).toEqual([]);
  });

  it("keeps ambiguity when ranges overlap without full coverage", () => {
    const result = alignLifecycle(
      [finding({ range: "^6.0.0" })],
      artifactOf({ records: [record({ range: ">=6.5.0" })] }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.F1).toEqual({
      state: "ambiguous",
      candidates: [0],
      reason: "range-overlap",
    });
  });

  it("keeps ambiguity when a record range is unknown", () => {
    const result = alignLifecycle(
      [finding()],
      artifactOf({
        records: [record({ range: { unknown: "range was not published" } })],
      }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.F1).toEqual({
      state: "ambiguous",
      candidates: [0],
      reason: "range-unknown",
    });
  });

  it("keeps ambiguity when the finding range cannot be parsed", () => {
    const result = alignLifecycle(
      [finding({ range: "not a range" })],
      artifactOf(),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.F1).toEqual({
      state: "ambiguous",
      candidates: [0],
      reason: "range-unknown",
    });
  });

  it("retains every candidate when two records are each certain", () => {
    const result = alignLifecycle(
      [finding()],
      artifactOf({
        records: [
          record({ range: ">=1.0.0 <2.0.0" }),
          record({ range: ">=0.0.0 <3.0.0" }),
        ],
      }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.F1).toEqual({
      state: "ambiguous",
      candidates: [0, 1],
      reason: "multiple-certain",
    });
  });

  it("keeps not-examined apart from an examined package with no record", () => {
    const result = alignLifecycle(
      [
        finding({ id: "A", name: "never-looked-up" }),
        finding({ id: "B", name: "left-pad" }),
      ],
      artifactOf({ packagesExamined: ["left-pad"], records: [] }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.A).toEqual({
      state: "none",
      reason: "not-examined",
    });
    expect(result.alignment.findings.B).toEqual({
      state: "none",
      reason: "no-record",
    });
  });

  it("retains a record that names no finding as unmatched", () => {
    const result = alignLifecycle(
      [finding()],
      artifactOf({
        packagesExamined: ["left-pad", "other"],
        records: [record(), record({ name: "other" })],
      }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.unmatchedRecords).toEqual([1]);
  });

  it("retains a record disjoint from every same-name finding as unmatched", () => {
    const result = alignLifecycle(
      [finding({ range: "^6.0.0" })],
      artifactOf({ records: [record({ range: "^7.0.0" })] }),
      relateRanges,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.findings.F1).toEqual({
      state: "none",
      reason: "no-record",
    });
    expect(result.alignment.unmatchedRecords).toEqual([0]);
  });

  it("classifies every finding and record deterministically", () => {
    const findings = [
      finding({ id: "A", range: "^6.0.0" }),
      finding({ id: "B", name: "other", range: "1.0.0" }),
    ];
    const artifact = artifactOf({
      packagesExamined: ["left-pad", "other"],
      records: [
        record({ range: "^6.0.0" }),
        record({ name: "other", range: "^2.0.0" }),
      ],
    });

    const first = alignLifecycle(findings, artifact, relateRanges);
    const second = alignLifecycle(findings, artifact, relateRanges);

    expect(first).toEqual(second);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(Object.keys(first.alignment.findings).sort()).toEqual(["A", "B"]);
    expect(first.alignment.unmatchedRecords).toEqual([1]);
  });

  it("returns comparison-limit with no partial alignment when the budget runs out", () => {
    const result = alignLifecycle(
      [
        finding({ id: "A", range: "^6.0.0" }),
        finding({ id: "B", name: "other", range: "1.0.0" }),
      ],
      artifactOf({
        packagesExamined: ["left-pad", "other"],
        records: [record({ range: "<7.0.0" }), record({ name: "other" })],
      }),
      relateRanges,
      1,
    );

    expect(result).toEqual({
      ok: false,
      failure: { kind: "comparison-limit", limit: 1 },
    });
  });

  it("does not repeat a comparison already made in the same call", () => {
    let calls = 0;
    const relate = (a: string, b: string) => {
      calls += 1;
      return relateRanges(a, b);
    };

    const result = alignLifecycle(
      [finding({ id: "A" }), finding({ id: "B" })],
      artifactOf(),
      relate,
    );

    expect(result.ok).toBe(true);
    expect(calls).toBe(1);
  });

  it("states a finite default comparison budget", () => {
    expect(COMPARISON_BUDGET).toBe(20_000);
  });
});

let workspace: string;

beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), "nav-lifecycle-"));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

const write = async (name: string, body: string): Promise<string> => {
  const filePath = path.join(workspace, name);
  await writeFile(filePath, body, "utf8");
  return filePath;
};

describe("readLifecycle", () => {
  it("accepts an artifact a producer wrote", async () => {
    const filePath = await write(
      "lifecycle.json",
      JSON.stringify(artifactOf()),
    );
    const result = await readLifecycle(filePath);

    expect(result.ok).toBe(true);
    expect(result.ok && result.lifecycle.records[0]?.name).toBe("left-pad");
  });

  it("names a missing file as missing", async () => {
    const result = await readLifecycle(path.join(workspace, "absent.json"));
    expect(result.ok ? undefined : result.failure.kind).toBe("missing");
  });

  it("separates unreadable JSON from an unreadable artifact", async () => {
    const broken = await readLifecycle(await write("broken.json", "{ nope"));
    expect(broken.ok ? undefined : broken.failure.kind).toBe("not-json");
  });

  it("names an unsupported version before considering its shape", async () => {
    const result = await readLifecycle(
      await write(
        "future.json",
        JSON.stringify({ schemaVersion: LIFECYCLE_SCHEMA_VERSION + 1 }),
      ),
    );

    expect(result.ok ? undefined : result.failure.kind).toBe(
      "unsupported-version",
    );
  });

  it("names an artifact whose record is outside the roster as not-a-lifecycle", async () => {
    const result = await readLifecycle(
      await write(
        "contradiction.json",
        JSON.stringify({
          schemaVersion: LIFECYCLE_SCHEMA_VERSION,
          reportDigest: DIGEST,
          producer: { name: "registry-scrape", version: "1.0.0" },
          observedAt: "2026-12-01T00:00:00Z",
          packagesExamined: ["chalk"],
          records: [record()],
        }),
      ),
    );

    expect(result.ok ? undefined : result.failure.kind).toBe("not-a-lifecycle");
  });

  it("refuses a file larger than the stated byte cap", async () => {
    const big = "x".repeat(LIFECYCLE_LIMITS.bytes + 1);
    const filePath = await write("big.json", big);
    const result = await readLifecycle(filePath);

    expect(result.ok ? undefined : result.failure.kind).toBe("unreadable");
    expect(
      result.ok
        ? ""
        : result.failure.kind === "unreadable"
          ? result.failure.reason
          : "",
    ).toContain("larger than");
  });
});

describe("acquireLifecycle", () => {
  it("returns no evidence and no warning when no artifact was supplied", async () => {
    const outcome = await acquireLifecycle(null, [finding()], DIGEST);
    expect(outcome).toEqual({ evidence: null, warning: null });
  });

  it("degrades a failed artifact to unavailable with a warning, not a thrown error", async () => {
    const outcome = await acquireLifecycle(
      path.join(workspace, "absent.json"),
      [finding()],
      DIGEST,
    );

    expect(outcome.warning).not.toBeNull();
    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") return;
    expect(outcome.evidence.artifactLabel).toBe("absent.json");
    expect(outcome.evidence.failure.kind).toBe("missing");
    expect(outcome.evidence.failure.detail).toContain("absent.json");
  });

  it("never publishes the local directory in the label or the detail", async () => {
    const filePath = path.join(workspace, "absent.json");
    const outcome = await acquireLifecycle(filePath, [finding()], DIGEST);

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") return;
    const served = JSON.stringify(outcome.evidence);
    expect(served).not.toContain(workspace);
  });

  it("refuses a lifecycle artifact for a different report", async () => {
    const filePath = await write(
      "lifecycle.json",
      JSON.stringify(artifactOf({ reportDigest: "sha256:" + "9".repeat(64) })),
    );
    const outcome = await acquireLifecycle(filePath, [finding()], DIGEST);

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") return;
    expect(outcome.evidence.failure.kind).toBe("digest-mismatch");
  });

  it("degrades to unavailable when alignment needs more than the budget", async () => {
    const filePath = await write(
      "lifecycle.json",
      JSON.stringify(artifactOf()),
    );
    const outcome = await acquireLifecycle(
      filePath,
      [finding()],
      DIGEST,
      relateRanges,
      0,
    );

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") return;
    expect(outcome.evidence.failure.kind).toBe("comparison-limit");
  });

  it("returns aligned available evidence for a bound artifact", async () => {
    const filePath = await write(
      "lifecycle.json",
      JSON.stringify(artifactOf()),
    );
    const outcome = await acquireLifecycle(filePath, [finding()], DIGEST);

    expect(outcome.warning).toBeNull();
    expect(outcome.evidence?.status).toBe("available");
    if (outcome.evidence?.status !== "available") return;
    expect(outcome.evidence.alignment.findings.F1).toEqual({
      state: "certain",
      record: 0,
    });
  });
});

describe("artifactLabelOf", () => {
  it("keeps the file name and drops the directory", () => {
    expect(artifactLabelOf("/home/user/artifacts/lifecycle.json")).toBe(
      "lifecycle.json",
    );
  });

  it("falls back to a safe name when the base is not displayable", () => {
    expect(artifactLabelOf("x".repeat(200))).toBe("lifecycle artifact");
    expect(artifactLabelOf("")).toBe("lifecycle artifact");
  });
});
