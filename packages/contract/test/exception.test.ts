import { describe, expect, it } from "vitest";
import {
  decodeExceptionArtifact,
  EffectiveDateSchema,
  EXCEPTION_FAILURE_KINDS,
  EXCEPTION_LIMITS,
  EXCEPTION_MATCH_REASONS,
  EXCEPTION_REVIEW_STATES,
  EXCEPTION_SCHEMA_VERSION,
  ExceptionArtifactSchema,
  ExceptionAvailableSchema,
  ExceptionEvidenceSchema,
  ExceptionFailureSchema,
} from "../src/exception.js";
import { TimestampSchema } from "../src/time.js";

const digest = `sha256:${"a".repeat(64)}`;

const unknown = (reason = "the test omits it") => ({ unknown: reason });

const asserted = (value: string) => ({ origin: "asserted" as const, value });

const record = (): Record<string, unknown> => ({
  id: "EX-001",
  advisoryIds: ["GHSA-vh95-rmgr-6w4m"],
  package: {
    name: "minimist",
    range: unknown("the register states no version range"),
    paths: unknown("the register states no package path"),
  },
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2026-04-01T00:00:00Z",
  owner: asserted("Security lead"),
  justification: asserted("Accepted until the loader is replaced."),
  compensatingControls: [
    asserted("The vulnerable path is behind an authenticated route."),
  ],
  executionContext: asserted("Production runtime"),
  reachability: {
    state: "unreachable",
    evidence: "The vulnerable code path is not callable.",
    origin: "asserted",
  },
  reviewDate: "2026-03-01T00:00:00Z",
  source: {
    artifact: "risk-register.json",
    createdAt: "2026-01-01T00:00:00Z",
  },
  active: true,
});

type TestArtifact = {
  schemaVersion: number;
  kind: string;
  producer: { name: string; version: string | { unknown: string } };
  createdAt: string | { unknown: string };
  subject: unknown;
  data: {
    policy: {
      expiryDays: number | { unknown: string };
      reviewIntervalDays: number | { unknown: string };
    };
    records: Record<string, unknown>[];
    history: unknown;
  };
};

const base = (): TestArtifact => ({
  schemaVersion: EXCEPTION_SCHEMA_VERSION,
  kind: "exception-register",
  producer: { name: "risk-register", version: "1.0.0" },
  createdAt: "2026-01-01T00:00:00Z",
  subject: { kind: "report", digest },
  data: {
    policy: { expiryDays: 90, reviewIntervalDays: 30 },
    records: [record()],
    history: [
      {
        exceptionId: "EX-001",
        recordedAt: "2025-10-01T00:00:00Z",
        expiresAt: "2026-01-01T00:00:00Z",
      },
    ],
  },
});

const firstRecord = (artifact: TestArtifact): Record<string, unknown> => {
  const record = artifact.data.records[0];

  if (record === undefined) {
    throw new Error("the test fixture must have a record");
  }

  return record;
};

describe("exception artifact schema", () => {
  it("accepts a complete register with stated and unknown facts", () => {
    expect(ExceptionArtifactSchema.safeParse(base()).success).toBe(true);
  });

  it("requires every field that can be unknown, including owner and active", () => {
    const { owner: _owner, ...withoutOwner } = record();
    const artifact = base();
    artifact.data.records = [withoutOwner];

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("refuses an unknown without a reason", () => {
    const artifact = base();
    firstRecord(artifact).owner = { unknown: "" };

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("requires human judgments to carry asserted origin", () => {
    const artifact = base();
    firstRecord(artifact).justification = {
      origin: "observed",
      value: "Accepted",
    };

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("rejects a record that names neither an advisory nor a package", () => {
    const artifact = base();
    const record = firstRecord(artifact);
    record.advisoryIds = [];
    (record.package as Record<string, unknown>).name = unknown();

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("accepts a package-wide record with no advisory identifiers", () => {
    const artifact = base();
    firstRecord(artifact).advisoryIds = [];

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(true);
  });

  it("names an advisory identifier once, case-insensitively", () => {
    const artifact = base();
    firstRecord(artifact).advisoryIds = [
      "GHSA-vh95-rmgr-6w4m",
      "ghsa-vh95-rmgr-6w4m",
    ];

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("requires the exception-register kind", () => {
    const artifact = base();
    artifact.kind = "lifecycle";

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("accepts a project subject with an unknown project label", () => {
    const artifact = base();
    artifact.subject = {
      kind: "project",
      label: unknown("the source states no project label"),
    };

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(true);
  });

  it("refuses a project label that is a path", () => {
    const artifact = base();
    artifact.subject = {
      kind: "project",
      label: "team/checkout-service",
    };

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("refuses a non-positive or oversized policy interval", () => {
    const artifact = base();
    artifact.data.policy.expiryDays = 0;
    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);

    const tooLong = base();
    tooLong.data.policy.expiryDays = 3651;
    expect(ExceptionArtifactSchema.safeParse(tooLong).success).toBe(false);
  });

  it("accepts unknown policy intervals with reasons", () => {
    const artifact = base();
    artifact.data.policy.expiryDays = unknown();
    artifact.data.policy.reviewIntervalDays = unknown();

    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(true);
  });

  it("bounds records, history, controls, paths, advisory ids, and text", () => {
    const tooManyRecords = base();
    tooManyRecords.data.records = Array.from(
      { length: EXCEPTION_LIMITS.records + 1 },
      (_, index) => ({ ...record(), id: `EX-${index}` }),
    );
    expect(ExceptionArtifactSchema.safeParse(tooManyRecords).success).toBe(
      false,
    );

    const tooManyHistory = base();
    tooManyHistory.data.history = Array.from(
      { length: EXCEPTION_LIMITS.history + 1 },
      () => ({
        exceptionId: "EX-001",
        recordedAt: "2025-10-01T00:00:00Z",
        expiresAt: "2026-01-01T00:00:00Z",
      }),
    );
    expect(ExceptionArtifactSchema.safeParse(tooManyHistory).success).toBe(
      false,
    );

    const tooManyControls = base();
    (
      tooManyControls.data.records[0] as Record<string, unknown>
    ).compensatingControls = Array.from(
      { length: EXCEPTION_LIMITS.controls + 1 },
      () => asserted("control"),
    );
    expect(ExceptionArtifactSchema.safeParse(tooManyControls).success).toBe(
      false,
    );

    const tooManyPaths = base();
    (
      (tooManyPaths.data.records[0] as Record<string, unknown>)
        .package as Record<string, unknown>
    ).paths = Array.from(
      { length: EXCEPTION_LIMITS.paths + 1 },
      () => "node_modules/pkg",
    );
    expect(ExceptionArtifactSchema.safeParse(tooManyPaths).success).toBe(false);

    const tooManyIds = base();
    (tooManyIds.data.records[0] as Record<string, unknown>).advisoryIds =
      Array.from(
        { length: EXCEPTION_LIMITS.advisoryIds + 1 },
        (_, index) => `id-${index}`,
      );
    expect(ExceptionArtifactSchema.safeParse(tooManyIds).success).toBe(false);

    const longText = base();
    (longText.data.records[0] as Record<string, unknown>).justification =
      asserted("x".repeat(EXCEPTION_LIMITS.text + 1));
    expect(ExceptionArtifactSchema.safeParse(longText).success).toBe(false);
  });

  it("validates a boolean active flag and accepts false", () => {
    const artifact = base();
    firstRecord(artifact).active = false;
    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(true);

    firstRecord(artifact).active = "yes";
    expect(ExceptionArtifactSchema.safeParse(artifact).success).toBe(false);
  });
});

describe("exception artifact decoder", () => {
  it("decodes a valid artifact", () => {
    const decoded = decodeExceptionArtifact(base());

    expect(decoded.success).toBe(true);
  });

  it("settles compatibility before shape and reports the received version", () => {
    const decoded = decodeExceptionArtifact({
      schemaVersion: 2,
      kind: "exception-register",
    });

    expect(decoded).toEqual({
      success: false,
      error: {
        kind: "version",
        received: 2,
        supported: EXCEPTION_SCHEMA_VERSION,
      },
    });
  });

  it("refuses an absent version before shape", () => {
    const decoded = decodeExceptionArtifact({ kind: "exception-register" });

    expect(decoded.success).toBe(false);
    if (!decoded.success) {
      expect(decoded.error.kind).toBe("version");
    }
  });

  it("rejects a non-object root as a shape failure", () => {
    const decoded = decodeExceptionArtifact([]);

    expect(decoded).toEqual({
      success: false,
      error: { kind: "shape", paths: ["(root)"] },
    });
  });

  it("reports at most three shape paths", () => {
    const artifact = base();
    artifact.producer = { name: "", version: "" };
    artifact.createdAt = "not-a-time";
    artifact.data.policy.expiryDays = -1;
    artifact.data.records[0] = {};

    const decoded = decodeExceptionArtifact(artifact);

    expect(decoded.success).toBe(false);
    if (!decoded.success && decoded.error.kind === "shape") {
      expect(decoded.error.paths.length).toBeLessThanOrEqual(3);
      expect(decoded.error.paths.length).toBeGreaterThan(0);
    }
  });
});

describe("exception review vocabulary and evidence", () => {
  it("declares the roadmap review states and the disabled state", () => {
    expect(EXCEPTION_REVIEW_STATES).toEqual([
      "active",
      "expired",
      "review-due",
      "no-expiry",
      "unmatched",
      "ambiguous",
      "disabled",
    ]);
  });

  it("declares the match reasons and failure kinds", () => {
    expect(EXCEPTION_MATCH_REASONS).toEqual([
      "multiple-findings",
      "range-overlap",
      "range-unknown",
    ]);
    expect(EXCEPTION_FAILURE_KINDS).toContain("comparison-limit");
    expect(EXCEPTION_FAILURE_KINDS).toContain("digest-mismatch");
  });

  it("allows an effective date to agree with its basis only", () => {
    expect(
      EffectiveDateSchema.safeParse({
        basis: "unknown",
        value: unknown(),
      }).success,
    ).toBe(true);
    expect(
      EffectiveDateSchema.safeParse({
        basis: "unknown",
        value: "2026-01-01T00:00:00Z",
      }).success,
    ).toBe(false);
    expect(
      EffectiveDateSchema.safeParse({
        basis: "record",
        value: unknown(),
      }).success,
    ).toBe(false);
  });

  it("requires one review per record and a matched finding entry", () => {
    const artifact = base();
    const available = {
      status: "available",
      artifact,
      alignment: {
        findings: { minimist: [] },
        reviews: [],
      },
      evaluatedAt: "2026-02-01T00:00:00Z",
    };

    const noReview = ExceptionAvailableSchema.safeParse(available);
    expect(noReview.success).toBe(false);

    const review = {
      index: 0,
      match: { state: "matched", findingId: "minimist" },
      state: "active",
      duplicate: false,
      renewed: false,
      expiry: {
        basis: "record",
        value: "2026-04-01T00:00:00Z",
      },
      reviewDate: {
        basis: "record",
        value: "2026-03-01T00:00:00Z",
      },
    };

    const notListed = ExceptionAvailableSchema.safeParse({
      ...available,
      alignment: { findings: { minimist: [] }, reviews: [review] },
    });
    expect(notListed.success).toBe(false);

    const listed = ExceptionAvailableSchema.safeParse({
      ...available,
      alignment: { findings: { minimist: [0] }, reviews: [review] },
    });
    expect(listed.success).toBe(true);
  });

  it("distinguishes available and unavailable evidence", () => {
    expect(
      ExceptionEvidenceSchema.safeParse({
        status: "unavailable",
        artifactLabel: "exceptions.json",
        failure: {
          kind: "missing",
          detail: "No file exists at exceptions.json.",
        },
      }).success,
    ).toBe(true);
    expect(
      ExceptionEvidenceSchema.safeParse({ status: "available" }).success,
    ).toBe(false);
  });

  it("bounds failure details", () => {
    expect(
      ExceptionFailureSchema.safeParse({
        kind: "missing",
        detail: "x".repeat(401),
      }).success,
    ).toBe(false);
  });

  it("requires offset timestamps", () => {
    expect(TimestampSchema.safeParse("2026-01-01T00:00:00").success).toBe(
      false,
    );
    expect(TimestampSchema.safeParse("2026-01-01T00:00:00Z").success).toBe(
      true,
    );
  });
});
