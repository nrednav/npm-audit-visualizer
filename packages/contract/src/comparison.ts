import { z } from "zod";
import { SeveritySchema } from "./severity.js";
import { DigestSchema, isSafeLabel } from "./source.js";

/**
 * A before-and-after comparison of two audit reports. It classifies findings
 * with stable report keys and advisory identity tokens, records the limits of
 * that matching, and never turns an absence into a fix claim.
 */
export const COMPARISON_CLASSES = [
  "new",
  "persistent",
  "no-longer-reported",
] as const;

export const ComparisonClassSchema = z.enum(COMPARISON_CLASSES);
export type ComparisonClass = z.infer<typeof ComparisonClassSchema>;

export const COMPARISON_FLAGS = [
  "range-changed",
  "advisory-identity-changed",
  "advisory-identity-appears-elsewhere",
] as const;

export const ComparisonFlagSchema = z.enum(COMPARISON_FLAGS);
export type ComparisonFlag = z.infer<typeof ComparisonFlagSchema>;

export const COMPARISON_LIMITS_BYTES = 1_048_576;
export const COMPARISON_LIMITS = {
  detail: 400,
  limitation: 400,
  advisory: 400,
} as const;

const SafeLabelSchema = z.string().min(1).max(120).refine(isSafeLabel, {
  message:
    "a label names an artifact and must not be a path: no separators, no drive prefix, at most 120 characters",
});

export const ComparisonSideSchema = z.object({
  severity: SeveritySchema.nullable(),
  range: z.string().nullable(),
  /** Readable advisory identifiers from this report's finding. */
  advisories: z.array(z.string().min(1).max(COMPARISON_LIMITS.advisory)),
});
export type ComparisonSide = z.infer<typeof ComparisonSideSchema>;

export const ComparisonEntrySchema = z.object({
  /** The report's own stable finding key. */
  key: z.string().min(1),
  name: z.string(),
  classification: ComparisonClassSchema,
  previous: ComparisonSideSchema.nullable(),
  current: ComparisonSideSchema.nullable(),
  flags: z.array(ComparisonFlagSchema),
  /**
   * Other report keys that carry the same advisory identity in the opposite
   * report. A renamed package can appear here; the comparison does not merge
   * the two findings.
   */
  relatedKeys: z.array(z.string().min(1)),
});
export type ComparisonEntry = z.infer<typeof ComparisonEntrySchema>;

export const ComparisonCountsSchema = z.object({
  new: z.number().int().nonnegative(),
  persistent: z.number().int().nonnegative(),
  noLongerReported: z.number().int().nonnegative(),
});
export type ComparisonCounts = z.infer<typeof ComparisonCountsSchema>;

export const COMPARISON_FAILURE_KINDS = [
  "missing",
  "unreadable",
  "not-json",
  "not-a-report",
  "unsupported-version",
] as const;

export const ComparisonFailureKindSchema = z.enum(COMPARISON_FAILURE_KINDS);
export type ComparisonFailureKind = z.infer<typeof ComparisonFailureKindSchema>;

export const ComparisonFailureSchema = z.object({
  kind: ComparisonFailureKindSchema,
  detail: z.string().min(1).max(COMPARISON_LIMITS.detail),
});
export type ComparisonFailure = z.infer<typeof ComparisonFailureSchema>;

export const ComparisonAvailableSchema = z.object({
  status: z.literal("available"),
  previousLabel: SafeLabelSchema,
  previousDigest: DigestSchema,
  entries: z.array(ComparisonEntrySchema),
  counts: ComparisonCountsSchema,
  /** Sentences that bound what the comparison can establish. */
  limitations: z.array(z.string().min(1).max(COMPARISON_LIMITS.limitation)),
});
export type ComparisonAvailable = z.infer<typeof ComparisonAvailableSchema>;

export const ComparisonUnavailableSchema = z.object({
  status: z.literal("unavailable"),
  artifactLabel: SafeLabelSchema,
  failure: ComparisonFailureSchema,
});
export type ComparisonUnavailable = z.infer<typeof ComparisonUnavailableSchema>;

export const ComparisonEvidenceSchema = z.discriminatedUnion("status", [
  ComparisonAvailableSchema,
  ComparisonUnavailableSchema,
]);
export type ComparisonEvidence = z.infer<typeof ComparisonEvidenceSchema>;
