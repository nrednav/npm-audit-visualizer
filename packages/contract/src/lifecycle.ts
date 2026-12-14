import { z } from "zod";
import { unknownable } from "./evidence.js";
import { DigestSchema, isSafeLabel, ProducerSchema } from "./source.js";
import { TimestampSchema } from "./time.js";

/**
 * A lifecycle artifact carries what a registry said about a package's
 * maintenance, which is a different claim from what an audit said about its
 * vulnerabilities. The two are kept apart because a deprecated package can be
 * clean and a maintained package can carry a critical finding, and a reader
 * deciding whether to migrate needs both facts unmerged.
 *
 * The constraint every field here serves: silence must never read as a claim.
 * A package with no record is not a maintained package, and a missing
 * observation time is not a fresh one. Every field that can be absent from a
 * producer's knowledge is therefore required and unknown only with a stated
 * reason, following the context artifact.
 */
export const LIFECYCLE_SCHEMA_VERSION = 1;

/**
 * What the publisher stated. There is no "maintained" member and no "stale"
 * member. Maintained would be an inference from the absence of a deprecation
 * notice, and the registry's silence is not evidence of maintenance. Stale is a
 * judgement about an observation time, not something a publisher states, so it
 * is derived at read time as an age rather than carried as a flag that could
 * disagree with the timestamp beside it.
 */
export const DEPRECATION_STATES = ["deprecated", "not-deprecated"] as const;

export const DeprecationStateSchema = z.enum(DEPRECATION_STATES);

export type DeprecationState = z.infer<typeof DeprecationStateSchema>;

/**
 * One publisher statement about one package.
 *
 * The match key is the package name, with an optional range. A bare version is
 * deliberately not offered: the audit's findings carry a name and a range
 * rather than a resolved version, so a record pinned to one exact version would
 * have nothing reliable to match against. When a record states a range that
 * does not cover the finding's range the match is ambiguous rather than made,
 * because "this note might concern your version" and "this note concerns your
 * version" lead a reader to different work.
 */
export const LifecycleRecordSchema = z.object({
  name: z.string().min(1),
  /**
   * The versions this statement is about, as the publisher or producer
   * expressed them. Unknown means the statement could not be bounded, which
   * weakens the match rather than the statement.
   */
  range: unknownable(z.string().min(1)),
  state: DeprecationStateSchema,
  /**
   * The publisher's own words, character for character. A paraphrase loses the
   * migration instruction, which is the part a reader acts on. Absent only with
   * a reason, because "the publisher gave no message" and "the producer did not
   * collect it" are different situations with different next steps.
   */
  message: unknownable(z.string().min(1)),
  /** Where the statement was read, so a reader can go and check it. */
  source: unknownable(z.string().min(1)),
  /**
   * When this record was observed, only when it differs from the artifact's own
   * observation time. One scrape observes many packages at once, so requiring a
   * time per record would invite a producer to invent precision it does not
   * have.
   */
  observedAt: unknownable(TimestampSchema).optional(),
});

export type LifecycleRecord = z.infer<typeof LifecycleRecordSchema>;

/**
 * Collection limits are stated here rather than in the reader, so the shape a
 * producer may write and the work a consumer must accept are the same fact. A
 * producer that needs to describe more packages than this splits the work
 * across artifacts, which is a visible choice; an unbounded file is not.
 */
export const LIFECYCLE_LIMITS = {
  examined: 5_000,
  records: 2_000,
  bytes: 1_048_576,
} as const;

export const LifecycleSchema = z
  .object({
    schemaVersion: z.literal(LIFECYCLE_SCHEMA_VERSION),
    /**
     * The exact audit bytes these statements belong beside. Required for the same
     * reason the context requires it: an artifact that cannot name its report is
     * a description of nothing in particular. A mismatch is reported as a named
     * unavailable state rather than a refused run, because the audit is the
     * payload the page exists to draw.
     */
    reportDigest: DigestSchema,
    producer: ProducerSchema,
    /**
     * When these statements were collected. Not the file's write time, and not
     * the audit time; those are different facts and the page labels them
     * separately.
     */
    observedAt: unknownable(TimestampSchema),
    /**
     * The packages the producer actually looked up. This is a roster rather than
     * a count because a count cannot say which packages were examined, and a
     * reader cannot tell covered from uncovered without the names. A package
     * absent from this list is unknown by construction, never not deprecated.
     */
    packagesExamined: z
      .array(z.string().min(1))
      .max(LIFECYCLE_LIMITS.examined)
      .refine((names) => new Set(names).size === names.length, {
        message: "packagesExamined names a package once",
      }),
    records: z.array(LifecycleRecordSchema).max(LIFECYCLE_LIMITS.records),
  })
  .refine(
    (artifact) => {
      const examined = new Set(artifact.packagesExamined);
      return artifact.records.every((record) => examined.has(record.name));
    },
    {
      message: "every record names a package in packagesExamined",
      path: ["records"],
    },
  );

export type Lifecycle = z.infer<typeof LifecycleSchema>;

/**
 * Why a finding could not be given one certain record. Each reason names the
 * doubt that remains, so a reader can tell which case they are in: the package
 * was never looked up, or two statements agree it is deprecated but not about
 * which versions.
 */
export const ALIGNMENT_REASONS = [
  "range-overlap",
  "range-unknown",
  "multiple-certain",
] as const;

export const AlignmentReasonSchema = z.enum(ALIGNMENT_REASONS);

export type AlignmentReason = z.infer<typeof AlignmentReasonSchema>;

/**
 * The two ways a finding can have no record. They are kept apart because they
 * lead to different next steps: a package nobody examined is a coverage gap in
 * the artifact, and an examined package with no record is a silence from its
 * publisher. Neither is evidence of maintenance.
 */
export const NONE_REASONS = ["not-examined", "no-record"] as const;

export const NoneReasonSchema = z.enum(NONE_REASONS);

export type NoneReason = z.infer<typeof NoneReasonSchema>;

/**
 * One finding's alignment. A certain alignment names one record index into the
 * artifact's array, so the publisher's words are never copied into a second
 * field where they could drift from the original. An ambiguous alignment keeps
 * every candidate, because dropping one would pick a fact on the reader's
 * behalf.
 */
export const FindingAlignmentSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("certain"),
    record: z.number().int().nonnegative(),
  }),
  z.object({
    state: z.literal("ambiguous"),
    candidates: z.array(z.number().int().nonnegative()).min(1),
    reason: AlignmentReasonSchema,
  }),
  z.object({
    state: z.literal("none"),
    reason: NoneReasonSchema,
  }),
]);

export type FindingAlignment = z.infer<typeof FindingAlignmentSchema>;

export const LifecycleAlignmentSchema = z.object({
  findings: z.record(z.string().min(1), FindingAlignmentSchema),
  /** Record indexes that name no finding, or no finding they can apply to. */
  unmatchedRecords: z.array(z.number().int().nonnegative()),
});

export type LifecycleAlignment = z.infer<typeof LifecycleAlignmentSchema>;

/**
 * A supplied artifact that could not be used. The failure keeps the kind and
 * the bounded detail the host had, and drops the local path: the page may name
 * a file, not the directory it sits in.
 */
export const LIFECYCLE_FAILURE_KINDS = [
  "missing",
  "unreadable",
  "not-json",
  "not-a-lifecycle",
  "unsupported-version",
  "digest-mismatch",
  "comparison-limit",
] as const;

export const LifecycleFailureSchema = z.object({
  kind: z.enum(LIFECYCLE_FAILURE_KINDS),
  /** A sentence or reason the reader can act on, already safe to display. */
  detail: z.string().min(1).max(400),
});

export type LifecycleFailure = z.infer<typeof LifecycleFailureSchema>;

export const LifecycleAvailableSchema = z.object({
  status: z.literal("available"),
  artifact: LifecycleSchema,
  alignment: LifecycleAlignmentSchema,
});

export type LifecycleAvailable = z.infer<typeof LifecycleAvailableSchema>;

export const LifecycleUnavailableSchema = z.object({
  status: z.literal("unavailable"),
  /** The artifact's own file name, never its directory. */
  artifactLabel: z.string().refine(isSafeLabel, {
    message: "a lifecycle artifact label must not be a path",
  }),
  failure: LifecycleFailureSchema,
});

export type LifecycleUnavailable = z.infer<typeof LifecycleUnavailableSchema>;

/**
 * Null means no artifact was supplied. It is a different claim from unavailable,
 * where one was supplied and could not be read: the first says nothing was
 * looked at, the second says something was looked at and failed.
 */
export const LifecycleEvidenceSchema = z.discriminatedUnion("status", [
  LifecycleAvailableSchema,
  LifecycleUnavailableSchema,
]);

export type LifecycleEvidence = z.infer<typeof LifecycleEvidenceSchema>;

export type LifecycleDecodeFailure =
  | {
      kind: "version";
      received: unknown;
      supported: typeof LIFECYCLE_SCHEMA_VERSION;
    }
  | { kind: "shape"; paths: string[] };

export type LifecycleDecodeResult =
  | { success: true; lifecycle: Lifecycle }
  | { success: false; error: LifecycleDecodeFailure };

const MAX_REPORTED_PATHS = 3;

const statedVersion = (input: object): unknown =>
  "schemaVersion" in input ? input.schemaVersion : undefined;

/**
 * Compatibility is settled before any statement is accepted, exactly as the
 * context decoder settles it. An artifact written to a later shape is refused
 * rather than read as though its extra statements did not exist, and an absent
 * version is a mismatch rather than a legacy default.
 *
 * The failure here is not terminal. The host turns it into a named unavailable
 * state and still serves the audit.
 */
export const decodeLifecycle = (input: unknown): LifecycleDecodeResult => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { success: false, error: { kind: "shape", paths: ["(root)"] } };
  }

  const received = statedVersion(input);

  if (received !== LIFECYCLE_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        kind: "version",
        received,
        supported: LIFECYCLE_SCHEMA_VERSION,
      },
    };
  }

  const parsed = LifecycleSchema.safeParse(input);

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

  return { success: true, lifecycle: parsed.data };
};
