import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeVerificationArtifact,
  OPERATOR_ATTRIBUTION_STATES,
  OUTCOME_LABELS,
  TEST_STATES,
  VERIFICATION_CHECKS,
  VERIFICATION_SCHEMA_VERSION,
  type VerificationArtifact,
  VerificationArtifactSchema,
} from "../src/verification.js";

type ReferenceFixtures = {
  scenarios: Array<{ id: string; description: string; artifact: unknown }>;
};

const referenceFixtures = JSON.parse(
  readFileSync(
    new URL("./fixtures/verification-reference-fixtures.json", import.meta.url),
    "utf8",
  ),
) as ReferenceFixtures;

const digest = (character: string) => `sha256:${character.repeat(64)}`;

const observation = {
  evidence: "npm ls showed one resolved version.",
  source: "npm ls",
  observedAt: "2026-12-15T00:00:00Z",
};

const attribution = {
  state: "supplied" as const,
  evidence: {
    origin: "asserted" as const,
    value: "The lockfile change was limited to the patched package.",
  },
  source: "release operator",
  observedAt: "2026-12-15T00:05:00Z",
};

const checks = {
  resolvedTree: { state: "expected-version-only" as const, ...observation },
  auditStatus: { state: "no-longer-reported" as const, ...observation },
  tests: { state: "pass" as const, ...observation },
  diffScope: { state: "targeted" as const, ...observation },
  operatorAttribution: attribution,
};

const artifactOf = (
  overrides: Partial<VerificationArtifact> = {},
): VerificationArtifact => ({
  schemaVersion: VERIFICATION_SCHEMA_VERSION,
  kind: "verification-evidence",
  producer: { name: "remediation-verifier", version: "1.0.0" },
  createdAt: "2026-12-15T00:10:00Z",
  subject: { kind: "report", digest: digest("a") },
  data: { checks },
  ...overrides,
});

describe("the verification artifact", () => {
  it("accepts every check with its own state, evidence, source, and time", () => {
    const artifact = artifactOf();
    const parsed = VerificationArtifactSchema.safeParse(artifact);

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.data.checks).toEqual(checks);
  });

  it("accepts a partial artifact with omitted checks or unknown states", () => {
    const partial = artifactOf({
      data: {
        checks: {
          resolvedTree: {
            state: "unknown",
            evidence: { unknown: "the tree was not inspected" },
            source: { unknown: "no inspector was run" },
            observedAt: { unknown: "nothing was observed" },
          },
        },
      },
    });

    const parsed = VerificationArtifactSchema.safeParse(partial);

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.data.checks.tests).toBeUndefined();
  });

  it("requires the asserted origin on operator attribution", () => {
    const result = VerificationArtifactSchema.safeParse(
      artifactOf({
        data: {
          checks: {
            operatorAttribution: {
              ...attribution,
              evidence: {
                origin: "observed",
                value:
                  "The lockfile change was limited to the patched package.",
              },
            } as never,
          },
        },
      }),
    );

    expect(result.success).toBe(false);
  });

  it("rejects a state outside a check's vocabulary", () => {
    const result = VerificationArtifactSchema.safeParse(
      artifactOf({
        data: {
          checks: {
            tests: { ...observation, state: "maybe" } as never,
          },
        },
      }),
    );

    expect(result.success).toBe(false);
  });

  it("refuses an absent or later schema version before shape", () => {
    const { schemaVersion: _omitted, ...withoutVersion } = artifactOf();
    const absent = decodeVerificationArtifact(withoutVersion);
    const later = decodeVerificationArtifact({
      ...artifactOf(),
      schemaVersion: VERIFICATION_SCHEMA_VERSION + 1,
      data: "not-an-object",
    });

    expect(absent).toEqual({
      success: false,
      error: {
        kind: "version",
        received: undefined,
        supported: VERIFICATION_SCHEMA_VERSION,
      },
    });
    expect(later).toEqual({
      success: false,
      error: {
        kind: "version",
        received: VERIFICATION_SCHEMA_VERSION + 1,
        supported: VERIFICATION_SCHEMA_VERSION,
      },
    });
  });

  it("reports at most three shape paths", () => {
    const decoded = decodeVerificationArtifact({
      ...artifactOf(),
      producer: { name: "", version: 4 },
      subject: { kind: "somewhere" },
      data: {
        checks: {
          resolvedTree: {
            state: "wrong",
            evidence: 7,
            source: [],
            observedAt: 3,
          },
          auditStatus: {
            state: "wrong",
            evidence: 7,
            source: [],
            observedAt: 3,
          },
          tests: { state: "wrong", evidence: 7, source: [], observedAt: 3 },
        },
      },
    });

    expect(decoded.success).toBe(false);
    if (decoded.success || decoded.error.kind !== "shape") {
      return;
    }

    expect(decoded.error.paths.length).toBeGreaterThan(0);
    expect(decoded.error.paths.length).toBeLessThanOrEqual(3);
  });

  it("treats a non-object root as a shape failure", () => {
    for (const input of [null, undefined, "evidence", 5, []]) {
      expect(decodeVerificationArtifact(input)).toEqual({
        success: false,
        error: { kind: "shape", paths: ["(root)"] },
      });
    }
  });

  it("bounds evidence, source text, and asserted notes", () => {
    const tooLong = (length: number) => "x".repeat(length);

    expect(
      VerificationArtifactSchema.safeParse(
        artifactOf({
          data: {
            checks: {
              tests: { ...observation, state: "pass", evidence: tooLong(2001) },
            },
          },
        }),
      ).success,
    ).toBe(false);

    expect(
      VerificationArtifactSchema.safeParse(
        artifactOf({
          data: {
            checks: {
              tests: { ...observation, state: "pass", source: tooLong(401) },
            },
          },
        }),
      ).success,
    ).toBe(false);

    expect(
      VerificationArtifactSchema.safeParse(
        artifactOf({
          data: {
            checks: {
              operatorAttribution: {
                ...attribution,
                evidence: { origin: "asserted", value: tooLong(2001) },
              },
            },
          },
        }),
      ).success,
    ).toBe(false);
  });

  it("requires lowercase digests and both digests on a comparison subject", () => {
    const badReport = artifactOf({
      subject: { kind: "report", digest: `sha256:${"A".repeat(64)}` },
    });
    const badComparison = artifactOf({
      subject: { kind: "comparison", reportDigest: digest("a") } as never,
    });

    expect(VerificationArtifactSchema.safeParse(badReport).success).toBe(false);
    expect(VerificationArtifactSchema.safeParse(badComparison).success).toBe(
      false,
    );
  });

  it("declares five checks, five outcome labels, and the operator vocabulary", () => {
    expect(VERIFICATION_CHECKS).toEqual([
      "resolvedTree",
      "auditStatus",
      "tests",
      "diffScope",
      "operatorAttribution",
    ]);
    expect(OUTCOME_LABELS).toEqual([
      "NO_LONGER_REPORTED",
      "STILL_REPORTED",
      "EXCEPTION_DOCUMENTED",
      "ROLLED_BACK",
      "VERIFICATION_INCOMPLETE",
    ]);
    expect(OPERATOR_ATTRIBUTION_STATES).toEqual([
      "supplied",
      "absent",
      "unknown",
    ]);
    expect(TEST_STATES).toContain("not-run");
  });

  it("validates every reference scenario and covers the required cases", () => {
    expect(referenceFixtures.scenarios.map((scenario) => scenario.id)).toEqual([
      "direct-upgrade",
      "transitive-change",
      "no-patch",
      "rollback",
      "exception-documented",
      "test-failure",
      "operator-attribution",
    ]);

    for (const scenario of referenceFixtures.scenarios) {
      expect(decodeVerificationArtifact(scenario.artifact).success).toBe(true);
      expect(scenario.description.length).toBeGreaterThan(0);
    }
  });

  it("does not throw on arbitrary input", () => {
    for (const input of [undefined, null, 0, "", [], {}]) {
      expect(() => decodeVerificationArtifact(input)).not.toThrow();
    }
  });
});
