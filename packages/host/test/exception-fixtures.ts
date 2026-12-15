import {
  EXCEPTION_SCHEMA_VERSION,
  type ExceptionArtifact,
  type ExceptionRecord,
} from "@npm-audit-visualizer/contract";

export const REPORT_DIGEST = `sha256:${"a".repeat(64)}`;

export const unknown = (reason = "the test omits it") => ({ unknown: reason });

export const asserted = (value: string) => ({
  origin: "asserted" as const,
  value,
});

export const recordOf = (
  overrides: Partial<ExceptionRecord> = {},
): ExceptionRecord => ({
  id: "EX-001",
  advisoryIds: ["GHSA-vh95-rmgr-6w4m"],
  package: {
    name: "minimist",
    range: unknown("the test does not restrict the range"),
    paths: unknown("the test names no package path"),
  },
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2026-04-01T00:00:00Z",
  owner: asserted("Security lead"),
  justification: asserted("Accepted until the loader is replaced."),
  compensatingControls: [asserted("The route requires authentication.")],
  executionContext: asserted("Production runtime"),
  reachability: {
    state: "unreachable",
    evidence: "The vulnerable path is not callable.",
    origin: "asserted",
  },
  reviewDate: "2026-03-01T00:00:00Z",
  source: {
    artifact: "risk-register.json",
    createdAt: unknown("the test registers no creation time"),
  },
  active: true,
  ...overrides,
});

export const artifactOf = (
  options: {
    records?: ExceptionRecord[];
    policy?: ExceptionArtifact["data"]["policy"];
    history?: ExceptionArtifact["data"]["history"];
    subject?: ExceptionArtifact["subject"];
    digest?: string;
  } = {},
): ExceptionArtifact => ({
  schemaVersion: EXCEPTION_SCHEMA_VERSION,
  kind: "exception-register",
  producer: { name: "risk-register", version: "1.0.0" },
  createdAt: "2026-01-01T00:00:00Z",
  subject: options.subject ?? {
    kind: "report",
    digest: options.digest ?? REPORT_DIGEST,
  },
  data: {
    policy: options.policy ?? {
      expiryDays: unknown("the test sets no expiry policy"),
      reviewIntervalDays: unknown("the test sets no review policy"),
    },
    records: options.records ?? [recordOf()],
    history: options.history ?? unknown("the test supplies no history"),
  },
});
