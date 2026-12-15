import { z } from "zod";
import { unknownable } from "./evidence.js";
import { DigestSchema, isSafeLabel, ProducerSchema } from "./source.js";
import { TimestampSchema } from "./time.js";

/**
 * The external verification artifact names observations made after a
 * remediation attempt. Each check is a separate claim with its own evidence,
 * source, and observation time. The visualizer preserves the claims and never
 * upgrades them into proof that the project is safe.
 */
export const VERIFICATION_SCHEMA_VERSION = 1;

export const VERIFICATION_KIND = "verification-evidence";

export const VERIFICATION_CHECKS = [
  "resolvedTree",
  "auditStatus",
  "tests",
  "diffScope",
  "operatorAttribution",
] as const;

export type VerificationCheckName = (typeof VERIFICATION_CHECKS)[number];

export const VERIFICATION_LIMITS = {
  bytes: 1_048_576,
  checks: VERIFICATION_CHECKS.length,
  text: 2_000,
  shortText: 400,
  label: 120,
  detail: 400,
} as const;

export const RESOLVED_TREE_STATES = [
  "expected-version-only",
  "mixed-versions",
  "removed",
  "rolled-back",
  "unknown",
] as const;

export const AUDIT_STATUS_STATES = [
  "still-reported",
  "no-longer-reported",
  "unknown",
] as const;

export const TEST_STATES = ["pass", "fail", "not-run", "unknown"] as const;

export const DIFF_SCOPE_STATES = [
  "targeted",
  "unrelated-changes",
  "unknown",
] as const;

export const OPERATOR_ATTRIBUTION_STATES = [
  "supplied",
  "absent",
  "unknown",
] as const;

export const ResolvedTreeStateSchema = z.enum(RESOLVED_TREE_STATES);
export type ResolvedTreeState = z.infer<typeof ResolvedTreeStateSchema>;

export const AuditStatusStateSchema = z.enum(AUDIT_STATUS_STATES);
export type AuditStatusState = z.infer<typeof AuditStatusStateSchema>;

export const TestStateSchema = z.enum(TEST_STATES);
export type TestState = z.infer<typeof TestStateSchema>;

export const DiffScopeStateSchema = z.enum(DIFF_SCOPE_STATES);
export type DiffScopeState = z.infer<typeof DiffScopeStateSchema>;

export const OperatorAttributionStateSchema = z.enum(
  OPERATOR_ATTRIBUTION_STATES,
);
export type OperatorAttributionState = z.infer<
  typeof OperatorAttributionStateSchema
>;

const MAX_REPORTED_PATHS = 3;

const SafeLabelSchema = z
  .string()
  .min(1)
  .max(VERIFICATION_LIMITS.label)
  .refine(isSafeLabel, {
    message:
      "a label names an artifact and must not be a path: no separators, no drive prefix, at most 120 characters",
  });

const EvidenceSchema = unknownable(
  z.string().min(1).max(VERIFICATION_LIMITS.text),
);

const SourceSchema = unknownable(
  z.string().min(1).max(VERIFICATION_LIMITS.shortText),
);

const ObservedAtSchema = unknownable(TimestampSchema);

const checkBase = {
  evidence: EvidenceSchema,
  source: SourceSchema,
  observedAt: ObservedAtSchema,
};

export const ResolvedTreeCheckSchema = z.object({
  state: ResolvedTreeStateSchema,
  ...checkBase,
});
export type ResolvedTreeCheck = z.infer<typeof ResolvedTreeCheckSchema>;

export const AuditStatusCheckSchema = z.object({
  state: AuditStatusStateSchema,
  ...checkBase,
});
export type AuditStatusCheck = z.infer<typeof AuditStatusCheckSchema>;

export const TestsCheckSchema = z.object({
  state: TestStateSchema,
  ...checkBase,
});
export type TestsCheck = z.infer<typeof TestsCheckSchema>;

export const DiffScopeCheckSchema = z.object({
  state: DiffScopeStateSchema,
  ...checkBase,
});
export type DiffScopeCheck = z.infer<typeof DiffScopeCheckSchema>;

/**
 * Operator attribution is an asserted note, not an observation. The evidence
 * carries the asserted origin, the source names the author, and observedAt is
 * the time the assertion names. An absent attribution is a stated absence; an
 * omitted check is unknown and belongs to a partial artifact.
 */
export const AssertedNoteSchema = z.object({
  origin: z.literal("asserted"),
  value: z.string().min(1).max(VERIFICATION_LIMITS.text),
});
export type AssertedNote = z.infer<typeof AssertedNoteSchema>;

export const OperatorAttributionCheckSchema = z.object({
  state: OperatorAttributionStateSchema,
  evidence: unknownable(AssertedNoteSchema),
  source: SourceSchema,
  observedAt: ObservedAtSchema,
});
export type OperatorAttributionCheck = z.infer<
  typeof OperatorAttributionCheckSchema
>;

/**
 * A partial artifact may omit a check or state an unknown state. Both survive
 * decoding; the derived outcome becomes VERIFICATION_INCOMPLETE instead of a
 * failure or a safe claim.
 */
export const VerificationChecksSchema = z.object({
  resolvedTree: ResolvedTreeCheckSchema.optional(),
  auditStatus: AuditStatusCheckSchema.optional(),
  tests: TestsCheckSchema.optional(),
  diffScope: DiffScopeCheckSchema.optional(),
  operatorAttribution: OperatorAttributionCheckSchema.optional(),
});
export type VerificationChecks = z.infer<typeof VerificationChecksSchema>;

export const VerificationSubjectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("report"), digest: DigestSchema }),
  z.object({
    kind: z.literal("comparison"),
    reportDigest: DigestSchema,
    previousReportDigest: DigestSchema,
  }),
]);
export type VerificationSubject = z.infer<typeof VerificationSubjectSchema>;

export const VerificationArtifactSchema = z.object({
  schemaVersion: z.literal(VERIFICATION_SCHEMA_VERSION),
  kind: z.literal(VERIFICATION_KIND),
  producer: ProducerSchema,
  createdAt: unknownable(TimestampSchema),
  subject: VerificationSubjectSchema,
  data: z.object({ checks: VerificationChecksSchema }),
});
export type VerificationArtifact = z.infer<typeof VerificationArtifactSchema>;

export type VerificationDecodeFailure =
  | {
      kind: "version";
      received: unknown;
      supported: typeof VERIFICATION_SCHEMA_VERSION;
    }
  | { kind: "shape"; paths: string[] };

export type VerificationDecodeResult =
  | { success: true; artifact: VerificationArtifact }
  | { success: false; error: VerificationDecodeFailure };

const statedVersion = (input: object): unknown =>
  "schemaVersion" in input ? input.schemaVersion : undefined;

export const decodeVerificationArtifact = (
  input: unknown,
): VerificationDecodeResult => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { success: false, error: { kind: "shape", paths: ["(root)"] } };
  }

  const received = statedVersion(input);

  if (received !== VERIFICATION_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        kind: "version",
        received,
        supported: VERIFICATION_SCHEMA_VERSION,
      },
    };
  }

  const parsed = VerificationArtifactSchema.safeParse(input);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        kind: "shape",
        paths: parsed.error.issues
          .slice(0, MAX_REPORTED_PATHS)
          .map((issue) => issue.path.map(String).join(".") || "(root)"),
      },
    };
  }

  return { success: true, artifact: parsed.data };
};

export const VERIFICATION_FAILURE_KINDS = [
  "missing",
  "unreadable",
  "not-json",
  "not-a-verification-evidence",
  "unsupported-version",
  "digest-mismatch",
] as const;

export const VerificationFailureKindSchema = z.enum(VERIFICATION_FAILURE_KINDS);
export type VerificationFailureKind = z.infer<
  typeof VerificationFailureKindSchema
>;

export const VerificationFailureSchema = z.object({
  kind: VerificationFailureKindSchema,
  detail: z.string().min(1).max(VERIFICATION_LIMITS.detail),
});
export type VerificationFailure = z.infer<typeof VerificationFailureSchema>;

export const VerificationAvailableSchema = z.object({
  status: z.literal("available"),
  artifact: VerificationArtifactSchema,
});
export type VerificationAvailable = z.infer<typeof VerificationAvailableSchema>;

export const VerificationUnavailableSchema = z.object({
  status: z.literal("unavailable"),
  artifactLabel: SafeLabelSchema,
  failure: VerificationFailureSchema,
});
export type VerificationUnavailable = z.infer<
  typeof VerificationUnavailableSchema
>;

export const VerificationEvidenceSchema = z.discriminatedUnion("status", [
  VerificationAvailableSchema,
  VerificationUnavailableSchema,
]);
export type VerificationEvidence = z.infer<typeof VerificationEvidenceSchema>;

/**
 * Remediation outcomes name only what the combined evidence supports. None of
 * these labels claims that the project is safe or that a finding was fixed.
 */
export const OUTCOME_LABELS = [
  "NO_LONGER_REPORTED",
  "STILL_REPORTED",
  "EXCEPTION_DOCUMENTED",
  "ROLLED_BACK",
  "VERIFICATION_INCOMPLETE",
] as const;

export const OutcomeLabelSchema = z.enum(OUTCOME_LABELS);
export type OutcomeLabel = z.infer<typeof OutcomeLabelSchema>;

export const OutcomeEntrySchema = z.object({
  key: z.string().min(1),
  name: z.string(),
  outcome: OutcomeLabelSchema,
  /** A sentence naming the evidence rule that produced the label. */
  basis: z.string().min(1).max(VERIFICATION_LIMITS.shortText),
});
export type OutcomeEntry = z.infer<typeof OutcomeEntrySchema>;
