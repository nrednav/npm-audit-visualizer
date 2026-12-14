import { z } from "zod";
import { unknownable } from "./evidence.js";
import { SeveritySchema } from "./severity.js";
import { DigestSchema, isSafeLabel, ProducerSchema } from "./source.js";
import { TimestampSchema } from "./time.js";

/**
 * An audit report describes one moment of one project, and says neither. This
 * artifact carries the statements the report leaves out, so a reader can tell
 * which territory the map covers instead of assuming the whole of it.
 *
 * The identity statement is first because everything else is a claim about the
 * report it names: a context that cannot name its report is a description of
 * nothing in particular.
 */
export const CONTEXT_SCHEMA_VERSION = 1;

/**
 * The dependency groups an audit can be run over. A free string would let a
 * producer state "production-ish" or "all except one", which no reader can act
 * on; three named scopes can each be checked against npm's own flag. The group
 * npm calls dev is named development here, because the reader is not npm.
 */
export const DEPENDENCY_SCOPES = ["all", "production", "development"] as const;

export const DependencyScopeSchema = z.enum(DEPENDENCY_SCOPES);

export type DependencyScope = z.infer<typeof DependencyScopeSchema>;

/**
 * Every metadata field is required and may be unknown only with a stated
 * reason. An optional field would make "the producer did not know" and "the
 * producer did not say" the same bytes on the wire, and a reader who cannot
 * tell those apart will read the silence as coverage. Requiring the field
 * forces the producer to choose.
 */
export const ContextSchema = z.object({
  schemaVersion: z.literal(CONTEXT_SCHEMA_VERSION),
  /** The exact bytes this context is about, so it cannot drift onto a later report. */
  reportDigest: DigestSchema,
  producer: ProducerSchema,
  createdAt: unknownable(TimestampSchema),
  /** When the audit finished. Not the file's write time, which is a different fact. */
  auditTime: unknownable(TimestampSchema),
  dependencyScope: unknownable(DependencyScopeSchema),
  /** The level the audit was asked to report at, which bounds what it looked for. */
  severityThreshold: unknownable(SeveritySchema),
  npmVersion: unknownable(z.string().min(1).max(64)),
  nodeVersion: unknownable(z.string().min(1).max(64)),
  /**
   * A label, not a path. The same rule holds here as for a source descriptor:
   * the tool promises not to publish the local filesystem layout, and a context
   * is written by a producer that may never have read that promise.
   */
  projectLabel: unknownable(
    z.string().refine(isSafeLabel, {
      message:
        "a project label names a project and must not be a path: no separators, no drive prefix, at most 120 characters",
    }),
  ),
});

export type Context = z.infer<typeof ContextSchema>;

export type ContextDecodeFailure =
  | {
      kind: "version";
      /** What the artifact claimed, or undefined when the field was absent. */
      received: unknown;
      supported: typeof CONTEXT_SCHEMA_VERSION;
    }
  | { kind: "shape"; paths: string[] };

export type ContextDecodeResult =
  | { success: true; context: Context }
  | { success: false; error: ContextDecodeFailure };

const MAX_REPORTED_PATHS = 3;

const statedVersion = (input: object): unknown =>
  "schemaVersion" in input ? input.schemaVersion : undefined;

/**
 * Compatibility is decided before any claim is accepted, so a context written
 * to a later shape is refused rather than read as if its extra statements did
 * not exist. The check is exact: no coercion, and an absent version is a
 * mismatch rather than a legacy default.
 */
export const decodeContext = (input: unknown): ContextDecodeResult => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { success: false, error: { kind: "shape", paths: ["(root)"] } };
  }

  const received = statedVersion(input);

  if (received !== CONTEXT_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        kind: "version",
        received,
        supported: CONTEXT_SCHEMA_VERSION,
      },
    };
  }

  const parsed = ContextSchema.safeParse(input);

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

  return { success: true, context: parsed.data };
};
