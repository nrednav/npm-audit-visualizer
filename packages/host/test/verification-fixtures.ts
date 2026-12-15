import {
  type AuditReport,
  AuditReportSchema,
  type ComparisonAvailable,
  type ComparisonEntry,
  type ExceptionAvailable,
  type OutcomeEntry,
  VERIFICATION_SCHEMA_VERSION,
  type VerificationArtifact,
  type VerificationChecks,
} from "@npm-audit-visualizer/contract";

export const CURRENT_DIGEST = `sha256:${"a".repeat(64)}`;
export const PREVIOUS_DIGEST = `sha256:${"b".repeat(64)}`;

export const unknown = (reason = "the test omits it") => ({ unknown: reason });

const observation = {
  evidence: "npm ls showed the resolved package version.",
  source: "npm ls",
  observedAt: "2026-12-15T01:00:00Z",
};

export const absentAttribution = {
  state: "absent" as const,
  evidence: unknown("the operator supplied no attribution"),
  source: unknown("the operator supplied no attribution"),
  observedAt: unknown("the operator supplied no attribution"),
};

export const suppliedAttribution = {
  state: "supplied" as const,
  evidence: {
    origin: "asserted" as const,
    value: "The upgrade was limited to the vulnerable package.",
  },
  source: "release operator",
  observedAt: "2026-12-15T01:05:00Z",
};

export const completeChecks = (
  overrides: Partial<VerificationChecks> = {},
): VerificationChecks => ({
  resolvedTree: {
    state: "expected-version-only",
    ...observation,
  },
  auditStatus: {
    state: "no-longer-reported",
    ...observation,
  },
  tests: { state: "pass", ...observation },
  diffScope: { state: "targeted", ...observation },
  operatorAttribution: absentAttribution,
  ...overrides,
});

export const artifactOf = (
  options: {
    checks?: VerificationChecks;
    subject?: VerificationArtifact["subject"];
    createdAt?: VerificationArtifact["createdAt"];
  } = {},
): VerificationArtifact => ({
  schemaVersion: VERIFICATION_SCHEMA_VERSION,
  kind: "verification-evidence",
  producer: { name: "remediation-verifier", version: "1.0.0" },
  createdAt: options.createdAt ?? "2026-12-15T01:10:00Z",
  subject: options.subject ?? { kind: "report", digest: CURRENT_DIGEST },
  data: { checks: options.checks ?? completeChecks() },
});

export type ReportFinding = {
  key: string;
  name?: string;
  severity?: "info" | "low" | "moderate" | "high" | "critical";
  range?: string;
  advisories?: Array<{ url: string; source?: number }>;
};

export const auditReportOf = (
  findings: readonly ReportFinding[],
): AuditReport => {
  const counts = {
    info: 0,
    low: 0,
    moderate: 0,
    high: 0,
    critical: 0,
    total: findings.length,
  };

  for (const finding of findings) {
    const severity = finding.severity ?? "moderate";
    counts[severity] += 1;
  }

  return AuditReportSchema.parse({
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(
      findings.map((finding) => [
        finding.key,
        {
          name: finding.name ?? finding.key,
          severity: finding.severity ?? "moderate",
          isDirect: true,
          via: (finding.advisories ?? []).map((advisory) => ({
            source: advisory.source,
            name: finding.name ?? finding.key,
            dependency: finding.name ?? finding.key,
            title: "Test advisory",
            url: advisory.url,
            severity: finding.severity ?? "moderate",
            cwe: ["CWE-000"],
            cvss: { score: 5, vectorString: null },
            range: finding.range ?? "<1.0.0",
          })),
          range: finding.range ?? "<1.0.0",
          nodes: [`node_modules/${finding.key}`],
          fixAvailable: false,
        },
      ]),
    ),
    metadata: {
      vulnerabilities: counts,
      dependencies: {
        prod: findings.length,
        dev: 0,
        optional: 0,
        peer: 0,
        peerOptional: 0,
        total: findings.length,
      },
    },
  });
};

export const comparisonEntry = (
  overrides: Partial<ComparisonEntry> & Pick<ComparisonEntry, "key">,
): ComparisonEntry => ({
  name: overrides.key,
  classification: "persistent",
  previous: {
    severity: "moderate",
    range: "<1.0.0",
    advisories: ["GHSA-aaaa-bbbb-cccc"],
  },
  current: {
    severity: "moderate",
    range: "<1.0.0",
    advisories: ["GHSA-aaaa-bbbb-cccc"],
  },
  flags: [],
  relatedKeys: [],
  ...overrides,
});

export const comparisonOf = (
  entries: readonly ComparisonEntry[],
): ComparisonAvailable => ({
  status: "available",
  previousLabel: "previous.json",
  previousDigest: PREVIOUS_DIGEST,
  entries: [...entries],
  counts: {
    new: entries.filter((entry) => entry.classification === "new").length,
    persistent: entries.filter((entry) => entry.classification === "persistent")
      .length,
    noLongerReported: entries.filter(
      (entry) => entry.classification === "no-longer-reported",
    ).length,
  },
  limitations: [
    "The audit reports do not state that both audits used the same severity threshold and dependency scope.",
  ],
});

export const exceptionAvailableOf = (
  findings: Record<string, number[]>,
  states: Array<
    | "active"
    | "expired"
    | "review-due"
    | "no-expiry"
    | "disabled"
    | "unmatched"
    | "ambiguous"
  >,
): ExceptionAvailable => ({
  status: "available",
  artifact: {
    schemaVersion: 1,
    kind: "exception-register",
    producer: { name: "test", version: "1.0.0" },
    createdAt: "2026-12-01T00:00:00Z",
    subject: { kind: "report", digest: CURRENT_DIGEST },
    data: {
      policy: {
        expiryDays: unknown("no policy"),
        reviewIntervalDays: unknown("no policy"),
      },
      records: states.map((_, index) => ({
        id: `EX-${index}`,
        advisoryIds: [],
        package: {
          name: "test-package",
          range: unknown("no range"),
          paths: unknown("no paths"),
        },
        createdAt: unknown("no creation time"),
        expiresAt: unknown("no expiry"),
        owner: unknown("no owner"),
        justification: {
          origin: "asserted" as const,
          value: "Accepted for the test.",
        },
        compensatingControls: unknown("no controls"),
        executionContext: unknown("no context"),
        reachability: {
          state: "unknown",
          evidence: unknown("no evidence"),
          origin: "asserted",
        },
        reviewDate: unknown("no review date"),
        source: {
          artifact: "exceptions.json",
          createdAt: unknown("no creation time"),
        },
        active: true,
      })),
      history: unknown("no history"),
    },
  },
  alignment: {
    findings,
    reviews: states.map((state, index) => ({
      index,
      match:
        state === "unmatched"
          ? { state: "unmatched" as const }
          : state === "ambiguous"
            ? {
                state: "ambiguous" as const,
                candidateFindingIds: ["a"],
                reason: "multiple-findings" as const,
              }
            : {
                state: "matched" as const,
                findingId:
                  Object.entries(findings).find(([, indexes]) =>
                    indexes.includes(index),
                  )?.[0] ?? "a",
              },
      state,
      duplicate: false,
      renewed: false,
      expiry: {
        basis: "unknown" as const,
        value: unknown("no expiry"),
      },
      reviewDate: {
        basis: "unknown" as const,
        value: unknown("no review date"),
      },
    })),
  },
  evaluatedAt: "2026-12-15T00:00:00Z",
});

export const outcomeOf = (
  key: string,
  outcome: OutcomeEntry["outcome"],
): OutcomeEntry => ({
  key,
  name: key,
  outcome,
  basis: "Test basis.",
});
