import { z } from "zod";
import {
  EvidenceOriginSchema,
  UnknownSchema,
  unknownable,
} from "./evidence.js";
import { DigestSchema, isSafeLabel, ProducerSchema } from "./source.js";
import { TimestampSchema } from "./time.js";

/**
 * An exception artifact is a second map beside the audit report: a human
 * assertion that a known reported risk is accepted, deferred, or compensated
 * for. It cannot prove that a risk is acceptable. Its records therefore keep
 * human judgments marked as asserted, keep every unstated field as an unknown
 * with a reason, and never alter the report's findings, severity, or counts.
 */
export const EXCEPTION_SCHEMA_VERSION = 1;

/**
 * Limits are stated in the contract rather than the reader, so the shape a
 * producer may write and the work a consumer must accept are one fact. A
 * producer that needs more records splits the work across artifacts, which is
 * a visible choice.
 */
export const EXCEPTION_LIMITS = {
  bytes: 1_048_576,
  records: 2_000,
  history: 2_000,
  advisoryIds: 20,
  paths: 200,
  controls: 20,
  text: 2_000,
  shortText: 400,
  label: 200,
  id: 120,
  packageName: 214,
  path: 400,
} as const;

const MAX_REPORTED_PATHS = 3;

const SafeLabelSchema = z
  .string()
  .min(1)
  .max(EXCEPTION_LIMITS.label)
  .refine(isSafeLabel, {
    message:
      "a label names an artifact and must not be a path: no separators, no drive prefix, at most 120 characters",
  });

/**
 * A human judgment. The origin is the literal asserted, so a justification or
 * an owner cannot decode while claiming to have been reported, observed, or
 * derived from the audit.
 */
export const AssertedTextSchema = z.object({
  origin: z.literal("asserted"),
  value: z.string().min(1).max(EXCEPTION_LIMITS.text),
});

export type AssertedText = z.infer<typeof AssertedTextSchema>;

/**
 * What the exception artifact is about. A report-scoped artifact names the
 * exact audit bytes it belongs beside. A project-scoped artifact is explicitly
 * broader and keeps its project label unknown when the source states none,
 * rather than borrowing the report's identity.
 */
export const ExceptionSubjectSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("report"),
    digest: DigestSchema,
  }),
  z.object({
    kind: z.literal("project"),
    label: unknownable(SafeLabelSchema),
  }),
]);

export type ExceptionSubject = z.infer<typeof ExceptionSubjectSchema>;

/**
 * Producer policy, not a visualizer default. Ninety days may be a stated
 * policy; it is never assumed. A missing policy is unknown with a reason.
 */
export const ExceptionPolicySchema = z.object({
  expiryDays: unknownable(z.number().int().positive().max(3650)),
  reviewIntervalDays: unknownable(z.number().int().positive().max(3650)),
});

export type ExceptionPolicy = z.infer<typeof ExceptionPolicySchema>;

export const REACHABILITY_STATES = [
  "reachable",
  "unreachable",
  "unknown",
] as const;

export const ReachabilityStateSchema = z.enum(REACHABILITY_STATES);

export type ReachabilityState = z.infer<typeof ReachabilityStateSchema>;

/**
 * A reachability claim is a state, the evidence offered for it, and where that
 * evidence came from. The origin may be asserted; the page must then present
 * it as an assertion rather than as proof.
 */
export const ExceptionReachabilitySchema = z.object({
  state: ReachabilityStateSchema,
  evidence: unknownable(z.string().min(1).max(EXCEPTION_LIMITS.shortText)),
  origin: EvidenceOriginSchema,
});

export type ExceptionReachability = z.infer<typeof ExceptionReachabilitySchema>;

export const ExceptionPackageContextSchema = z.object({
  name: unknownable(z.string().min(1).max(EXCEPTION_LIMITS.packageName)),
  range: unknownable(z.string().min(1).max(EXCEPTION_LIMITS.label)),
  /**
   * Package or dependency path context as the source expressed it. It is kept
   * for the reader and is not a match key: allowlist paths and npm install
   * paths use different syntaxes, and equating them would invent certainty.
   */
  paths: unknownable(
    z
      .array(z.string().min(1).max(EXCEPTION_LIMITS.path))
      .max(EXCEPTION_LIMITS.paths),
  ),
});

export type ExceptionPackageContext = z.infer<
  typeof ExceptionPackageContextSchema
>;

export const ExceptionSourceSchema = z.object({
  artifact: SafeLabelSchema,
  createdAt: unknownable(TimestampSchema),
});

export type ExceptionSource = z.infer<typeof ExceptionSourceSchema>;

const AdvisoryIdsSchema = z
  .array(z.string().min(1).max(EXCEPTION_LIMITS.label))
  .max(EXCEPTION_LIMITS.advisoryIds)
  .refine(
    (ids) =>
      new Set(ids.map((id) => id.trim().toUpperCase())).size === ids.length,
    { message: "advisoryIds names an identifier once" },
  );

/**
 * One exception record. Every field the producer might not know is required
 * and unknown only with a reason. A record must name an advisory identifier or
 * a package, so no record can claim to apply to nothing in particular.
 */
export const ExceptionRecordSchema = z
  .object({
    /** The producer's identifier. Not unique, because duplicates are shown. */
    id: z.string().min(1).max(EXCEPTION_LIMITS.id),
    advisoryIds: AdvisoryIdsSchema,
    package: ExceptionPackageContextSchema,
    createdAt: unknownable(TimestampSchema),
    expiresAt: unknownable(TimestampSchema),
    owner: unknownable(AssertedTextSchema),
    justification: unknownable(AssertedTextSchema),
    compensatingControls: unknownable(
      z.array(AssertedTextSchema).max(EXCEPTION_LIMITS.controls),
    ),
    executionContext: unknownable(AssertedTextSchema),
    reachability: ExceptionReachabilitySchema,
    reviewDate: unknownable(TimestampSchema),
    source: ExceptionSourceSchema,
    /**
     * Whether the source artifact marks the record as active. False stays
     * visible as a disabled record and is never counted as an in-force
     * exception. Adapters default an omitted NSPRecord active flag to true.
     */
    active: z.boolean(),
  })
  .refine(
    (record) =>
      record.advisoryIds.length > 0 || typeof record.package.name === "string",
    {
      message: "an exception names an advisory identifier or a package",
      path: ["advisoryIds"],
    },
  );

export type ExceptionRecord = z.infer<typeof ExceptionRecordSchema>;

/**
 * A prior entry supplied by the producer. It is the only source of a renewal
 * claim: a single current file cannot prove that an exception was renewed.
 */
export const ExceptionHistoryEntrySchema = z.object({
  exceptionId: z.string().min(1).max(EXCEPTION_LIMITS.id),
  recordedAt: TimestampSchema,
  expiresAt: unknownable(TimestampSchema),
});

export type ExceptionHistoryEntry = z.infer<typeof ExceptionHistoryEntrySchema>;

export const ExceptionDataSchema = z.object({
  policy: ExceptionPolicySchema,
  records: z.array(ExceptionRecordSchema).max(EXCEPTION_LIMITS.records),
  history: unknownable(
    z.array(ExceptionHistoryEntrySchema).max(EXCEPTION_LIMITS.history),
  ),
});

export type ExceptionData = z.infer<typeof ExceptionDataSchema>;

/**
 * The canonical artifact envelope. Compatibility is exact: a later shape is
 * refused rather than read as though its extra statements did not exist.
 */
export const ExceptionArtifactSchema = z.object({
  schemaVersion: z.literal(EXCEPTION_SCHEMA_VERSION),
  kind: z.literal("exception-register"),
  producer: ProducerSchema,
  createdAt: unknownable(TimestampSchema),
  subject: ExceptionSubjectSchema,
  data: ExceptionDataSchema,
});

export type ExceptionArtifact = z.infer<typeof ExceptionArtifactSchema>;

export const EXCEPTION_MATCH_REASONS = [
  "multiple-findings",
  "range-overlap",
  "range-unknown",
] as const;

export const ExceptionMatchReasonSchema = z.enum(EXCEPTION_MATCH_REASONS);

export type ExceptionMatchReason = z.infer<typeof ExceptionMatchReasonSchema>;

/**
 * One record's relation to the report's findings. A certain match names one
 * finding; an ambiguous match keeps every candidate; an unmatched record stays
 * present in the evidence and is never attached to a finding.
 */
export const ExceptionMatchSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("matched"),
    findingId: z.string().min(1),
  }),
  z.object({
    state: z.literal("ambiguous"),
    candidateFindingIds: z.array(z.string().min(1)).min(1),
    reason: ExceptionMatchReasonSchema,
  }),
  z.object({
    state: z.literal("unmatched"),
  }),
]);

export type ExceptionMatch = z.infer<typeof ExceptionMatchSchema>;

export const EXCEPTION_REVIEW_STATES = [
  "active",
  "expired",
  "review-due",
  "no-expiry",
  "unmatched",
  "ambiguous",
  "disabled",
] as const;

export const ExceptionReviewStateSchema = z.enum(EXCEPTION_REVIEW_STATES);

export type ExceptionReviewState = z.infer<typeof ExceptionReviewStateSchema>;

export const DATE_BASES = ["record", "policy", "unknown"] as const;

export const DateBasisSchema = z.enum(DATE_BASES);

export type DateBasis = z.infer<typeof DateBasisSchema>;

/**
 * An effective date and what produced it. A stated record date has basis
 * record; an interval supplied by artifact policy has basis policy; no stated
 * date or derivable interval has basis unknown with the reason preserved. The
 * discriminated union makes a basis disagreeing with its value impossible.
 */
export const EffectiveDateSchema = z.discriminatedUnion("basis", [
  z.object({ basis: z.literal("record"), value: TimestampSchema }),
  z.object({ basis: z.literal("policy"), value: TimestampSchema }),
  z.object({ basis: z.literal("unknown"), value: UnknownSchema }),
]);

export type EffectiveDate = z.infer<typeof EffectiveDateSchema>;

export const ExceptionReviewSchema = z.object({
  index: z.number().int().nonnegative(),
  match: ExceptionMatchSchema,
  state: ExceptionReviewStateSchema,
  duplicate: z.boolean(),
  renewed: z.boolean(),
  expiry: EffectiveDateSchema,
  reviewDate: EffectiveDateSchema,
});

export type ExceptionReview = z.infer<typeof ExceptionReviewSchema>;

export const ExceptionAlignmentSchema = z.object({
  /**
   * Every finding has an entry, empty when no exception record matched it.
   * Values are record indexes into the artifact's records array, in record
   * order. Ambiguous and unmatched records are never listed here.
   */
  findings: z.record(
    z.string().min(1),
    z.array(z.number().int().nonnegative()),
  ),
  reviews: z.array(ExceptionReviewSchema),
});

export type ExceptionAlignment = z.infer<typeof ExceptionAlignmentSchema>;

export const EXCEPTION_FAILURE_KINDS = [
  "missing",
  "unreadable",
  "not-json",
  "not-an-exception-register",
  "unsupported-version",
  "unrecognized-format",
  "digest-mismatch",
  "comparison-limit",
] as const;

export const ExceptionFailureKindSchema = z.enum(EXCEPTION_FAILURE_KINDS);

export type ExceptionFailureKind = z.infer<typeof ExceptionFailureKindSchema>;

export const ExceptionFailureSchema = z.object({
  kind: ExceptionFailureKindSchema,
  /** A sentence the reader can act on, already safe to display. */
  detail: z.string().min(1).max(400),
});

export type ExceptionFailure = z.infer<typeof ExceptionFailureSchema>;

export const ExceptionAvailableSchema = z
  .object({
    status: z.literal("available"),
    artifact: ExceptionArtifactSchema,
    alignment: ExceptionAlignmentSchema,
    /** The injected instant the review states were evaluated at. */
    evaluatedAt: TimestampSchema,
  })
  .refine(
    (evidence) =>
      evidence.alignment.reviews.length ===
      evidence.artifact.data.records.length,
    {
      message: "every exception record has one review",
      path: ["alignment", "reviews"],
    },
  )
  .refine(
    (evidence) =>
      evidence.alignment.reviews.every(
        (review) =>
          review.match.state !== "matched" ||
          (evidence.alignment.findings[review.match.findingId] ?? []).includes(
            review.index,
          ),
      ),
    {
      message: "a matched record is listed under its finding",
      path: ["alignment", "findings"],
    },
  );

export type ExceptionAvailable = z.infer<typeof ExceptionAvailableSchema>;

export const ExceptionUnavailableSchema = z.object({
  status: z.literal("unavailable"),
  /** The artifact's own file name, never its directory. */
  artifactLabel: SafeLabelSchema,
  failure: ExceptionFailureSchema,
});

export type ExceptionUnavailable = z.infer<typeof ExceptionUnavailableSchema>;

/**
 * Null means no artifact was supplied. Unavailable means one was supplied and
 * could not be used. The two claims are never conflated in the payload.
 */
export const ExceptionEvidenceSchema = z.discriminatedUnion("status", [
  ExceptionAvailableSchema,
  ExceptionUnavailableSchema,
]);

export type ExceptionEvidence = z.infer<typeof ExceptionEvidenceSchema>;

export type ExceptionDecodeFailure =
  | {
      kind: "version";
      received: unknown;
      supported: typeof EXCEPTION_SCHEMA_VERSION;
    }
  | { kind: "shape"; paths: string[] };

export type ExceptionDecodeResult =
  | { success: true; artifact: ExceptionArtifact }
  | { success: false; error: ExceptionDecodeFailure };

const statedVersion = (input: object): unknown =>
  "schemaVersion" in input ? input.schemaVersion : undefined;

/**
 * Compatibility is decided before shape acceptance, exactly as every other
 * artifact decoder in this contract settles it. An absent version is a
 * mismatch rather than a legacy default.
 */
export const decodeExceptionArtifact = (
  input: unknown,
): ExceptionDecodeResult => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { success: false, error: { kind: "shape", paths: ["(root)"] } };
  }

  const received = statedVersion(input);

  if (received !== EXCEPTION_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        kind: "version",
        received,
        supported: EXCEPTION_SCHEMA_VERSION,
      },
    };
  }

  const parsed = ExceptionArtifactSchema.safeParse(input);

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
