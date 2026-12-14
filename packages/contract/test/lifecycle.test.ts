import { describe, expect, it } from "vitest";
import {
  DEPRECATION_STATES,
  decodeLifecycle,
  FindingAlignmentSchema,
  LIFECYCLE_LIMITS,
  LIFECYCLE_SCHEMA_VERSION,
  type LifecycleDecodeResult,
  LifecycleEvidenceSchema,
  LifecycleFailureSchema,
  LifecycleSchema,
} from "../src/lifecycle.js";

const digest = "sha256:" + "c".repeat(64);

const producer = { name: "registry-scrape", version: "1.0.0" };

const deprecatedRecord = {
  name: "left-pad",
  range: "^1.3.0",
  state: "deprecated" as const,
  message:
    "This package is no longer maintained. Use the built-in String.prototype.padStart instead.",
  source: "npm registry",
  observedAt: "2026-12-01T00:00:00Z",
};

const stated = {
  schemaVersion: LIFECYCLE_SCHEMA_VERSION,
  reportDigest: digest,
  producer,
  observedAt: "2026-12-01T00:00:00Z",
  packagesExamined: ["left-pad", "chalk"],
  records: [deprecatedRecord],
};

const reason = "the producer did not look";
const unspecified = { unknown: reason };

const versionFailure = (decoded: LifecycleDecodeResult): unknown =>
  decoded.success
    ? undefined
    : decoded.error.kind === "version"
      ? decoded.error.received
      : undefined;

describe("lifecycle schema", () => {
  it("accepts an artifact whose every statement is stated", () => {
    expect(LifecycleSchema.safeParse(stated).success).toBe(true);
  });

  it("states exactly two deprecation states, and no maintained state", () => {
    expect(DEPRECATION_STATES).toEqual(["deprecated", "not-deprecated"]);
  });

  it("refuses a maintained state, because silence is not maintenance", () => {
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      records: [{ ...deprecatedRecord, state: "maintained" }],
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a stale state, because staleness is derived from a time", () => {
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      records: [{ ...deprecatedRecord, state: "stale" }],
    });
    expect(parsed.success).toBe(false);
  });

  it("keeps the publisher message verbatim, including its migration instruction", () => {
    const message =
      "Deprecated since 2024.\nMigrate to @scope/other@^3 before your next release.\nSee the migration guide for the renamed exports.";
    const parsed = LifecycleSchema.parse({
      ...stated,
      records: [{ ...deprecatedRecord, message }],
    });
    expect(parsed.records[0]?.message).toBe(message);
  });

  it("keeps whitespace and punctuation rather than normalising the notice", () => {
    const message = "  use `padStart()` instead — no further releases.  ";
    const parsed = LifecycleSchema.parse({
      ...stated,
      records: [{ ...deprecatedRecord, message }],
    });
    expect(parsed.records[0]?.message).toBe(message);
  });

  it("carries an unknown message with its reason, not an empty string", () => {
    const parsed = LifecycleSchema.parse({
      ...stated,
      records: [{ ...deprecatedRecord, message: unspecified }],
    });
    expect(parsed.records[0]?.message).toEqual({ unknown: reason });
  });

  it("refuses an omitted message, so silence cannot pass as no notice", () => {
    const { message: _message, ...withoutMessage } = deprecatedRecord;
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      records: [withoutMessage],
    });
    expect(parsed.success).toBe(false);
  });

  it("states a missing observation time as unknown with a reason", () => {
    const parsed = LifecycleSchema.parse({
      ...stated,
      observedAt: unspecified,
    });
    expect(parsed.observedAt).toEqual({ unknown: reason });
  });

  it("refuses an omitted observation time rather than defaulting to now", () => {
    const { observedAt: _observedAt, ...withoutTime } = stated;
    const parsed = LifecycleSchema.safeParse(withoutTime);
    expect(parsed.success).toBe(false);
  });

  it("keeps a per-record observation time only when it differs", () => {
    const parsed = LifecycleSchema.parse({
      ...stated,
      records: [{ ...deprecatedRecord, observedAt: "2026-11-20T00:00:00Z" }],
    });
    expect(parsed.records[0]?.observedAt).toBe("2026-11-20T00:00:00Z");
  });

  it("allows the per-record observation time to be absent entirely", () => {
    const { observedAt: _observedAt, ...record } = deprecatedRecord;
    const parsed = LifecycleSchema.parse({ ...stated, records: [record] });
    expect(parsed.records[0]?.observedAt).toBeUndefined();
  });

  it("carries an unknown range, so an unbounded statement stays unbounded", () => {
    const parsed = LifecycleSchema.parse({
      ...stated,
      records: [{ ...deprecatedRecord, range: unspecified }],
    });
    expect(parsed.records[0]?.range).toEqual({ unknown: reason });
  });

  it("offers no exact-version key, only a name and a range", () => {
    const parsed = LifecycleSchema.parse(stated);
    expect(Object.keys(parsed.records[0] ?? {}).sort()).toEqual([
      "message",
      "name",
      "observedAt",
      "range",
      "source",
      "state",
    ]);
  });

  it("binds the artifact to the exact report bytes", () => {
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      reportDigest: "sha256:zz",
    });
    expect(parsed.success).toBe(false);
  });

  it("requires the examined roster, so coverage cannot be implied", () => {
    const { packagesExamined: _packagesExamined, ...withoutRoster } = stated;
    const parsed = LifecycleSchema.safeParse(withoutRoster);
    expect(parsed.success).toBe(false);
  });

  it("accepts an empty roster when it declares no records", () => {
    const parsed = LifecycleSchema.parse({
      ...stated,
      packagesExamined: [],
      records: [],
    });
    expect(parsed.packagesExamined).toEqual([]);
  });

  it("refuses a record for a package the roster does not name", () => {
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      packagesExamined: ["chalk"],
      records: [deprecatedRecord],
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a roster that names a package more than once", () => {
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      packagesExamined: ["left-pad", "left-pad"],
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses more examined names than the stated limit", () => {
    const names = Array.from(
      { length: LIFECYCLE_LIMITS.examined + 1 },
      (_, index) => `package-${index}`,
    );
    const parsed = LifecycleSchema.safeParse({
      ...stated,
      packagesExamined: names,
      records: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses more records than the stated limit", () => {
    const records = Array.from(
      { length: LIFECYCLE_LIMITS.records + 1 },
      () => deprecatedRecord,
    );
    const parsed = LifecycleSchema.safeParse({ ...stated, records });
    expect(parsed.success).toBe(false);
  });
});

describe("lifecycle evidence", () => {
  it("accepts a certain alignment that names one record", () => {
    expect(
      FindingAlignmentSchema.safeParse({ state: "certain", record: 0 }).success,
    ).toBe(true);
  });

  it("accepts an ambiguous alignment that keeps every candidate", () => {
    expect(
      FindingAlignmentSchema.safeParse({
        state: "ambiguous",
        candidates: [0, 1],
        reason: "range-overlap",
      }).success,
    ).toBe(true);
  });

  it("refuses an ambiguous alignment that drops every candidate", () => {
    expect(
      FindingAlignmentSchema.safeParse({
        state: "ambiguous",
        candidates: [],
        reason: "range-overlap",
      }).success,
    ).toBe(false);
  });

  it("keeps not-examined and no-record apart", () => {
    const parsed = LifecycleEvidenceSchema.safeParse({
      status: "available",
      artifact: stated,
      alignment: {
        findings: {
          "left-pad": { state: "none", reason: "not-examined" },
          chalk: { state: "none", reason: "no-record" },
        },
        unmatchedRecords: [],
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("carries an unavailable state with a safe label and a failure kind", () => {
    expect(
      LifecycleEvidenceSchema.safeParse({
        status: "unavailable",
        artifactLabel: "lifecycle.json",
        failure: {
          kind: "missing",
          detail: "No file exists at lifecycle.json.",
        },
      }).success,
    ).toBe(true);
  });

  it("refuses an artifact label that leaks a path", () => {
    expect(
      LifecycleEvidenceSchema.safeParse({
        status: "unavailable",
        artifactLabel: "/home/user/lifecycle.json",
        failure: { kind: "missing", detail: "No file exists." },
      }).success,
    ).toBe(false);
  });

  it("accepts every declared failure kind", () => {
    for (const kind of [
      "missing",
      "unreadable",
      "not-json",
      "not-a-lifecycle",
      "unsupported-version",
      "digest-mismatch",
      "comparison-limit",
    ]) {
      expect(
        LifecycleFailureSchema.safeParse({ kind, detail: "x" }).success,
      ).toBe(true);
    }
  });
});

describe("decodeLifecycle", () => {
  it("decodes a stated artifact", () => {
    const decoded = decodeLifecycle(stated);
    expect(decoded.success).toBe(true);
  });

  it("refuses a later schema version instead of reading past it", () => {
    const decoded = decodeLifecycle({ ...stated, schemaVersion: 2 });
    expect(decoded.success).toBe(false);
    expect(versionFailure(decoded)).toBe(2);
  });

  it("treats an absent version as a mismatch, not a legacy default", () => {
    const { schemaVersion: _schemaVersion, ...withoutVersion } = stated;
    const decoded = decodeLifecycle(withoutVersion);
    expect(decoded.success).toBe(false);
    expect(versionFailure(decoded)).toBeUndefined();
  });

  it("reports a non-object as a shape failure at the root", () => {
    const decoded = decodeLifecycle("not an artifact");
    expect(decoded).toEqual({
      success: false,
      error: { kind: "shape", paths: ["(root)"] },
    });
  });

  it("reports an array as a shape failure rather than an empty artifact", () => {
    const decoded = decodeLifecycle([]);
    expect(decoded.success).toBe(false);
  });

  it("names the failing path when a record is malformed", () => {
    const decoded = decodeLifecycle({
      ...stated,
      records: [{ ...deprecatedRecord, state: "maintained" }],
    });
    expect(decoded).toEqual({
      success: false,
      error: { kind: "shape", paths: ["records.0.state"] },
    });
  });

  it("bounds the reported paths, so a broken artifact cannot flood the page", () => {
    const decoded = decodeLifecycle({
      ...stated,
      records: [
        { ...deprecatedRecord, state: "maintained" },
        { ...deprecatedRecord, state: "stale" },
        { ...deprecatedRecord, state: "unknown" },
        { ...deprecatedRecord, state: "dead" },
      ],
    });
    expect(decoded.success).toBe(false);
    if (!decoded.success && decoded.error.kind === "shape") {
      expect(decoded.error.paths).toHaveLength(3);
    }
  });
});
