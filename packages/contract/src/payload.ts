import { z } from "zod";
import { ComparisonEvidenceSchema } from "./comparison.js";
import { ContextSchema } from "./context.js";
import { DerivationSchema } from "./evidence.js";
import { ExceptionEvidenceSchema } from "./exception.js";
import { LifecycleEvidenceSchema } from "./lifecycle.js";
import { RemediationSchema } from "./remediation.js";
import { AdvisorySchema, MetadataSchema } from "./report.js";
import { ResolvedTreeEvidenceSchema } from "./resolved-tree.js";
import { SeveritySchema } from "./severity.js";
import { SourceDescriptorSchema } from "./source.js";
import { TimestampsSchema } from "./time.js";
import {
  OutcomeEntrySchema,
  VerificationEvidenceSchema,
} from "./verification.js";

/**
 * Where the host serves the payload and where the surface fetches it. Stated
 * once so the two sides cannot disagree about the address.
 */
export const REPORT_ROUTE = "/report.json";

export const FindingSchema = z.object({
  /** The report's own key. Stable across runs because it is not derived. */
  id: z.string().min(1),
  name: z.string(),
  severity: SeveritySchema,
  direct: z.boolean(),
  range: z.string(),
  /** The dependency chains the advisory reaches, as npm reports them. */
  paths: z.array(z.string()),
  /** Package names that introduce this vulnerability. */
  via: z.array(z.string()),
  effects: z.array(z.string()),
  advisories: z.array(AdvisorySchema),
  remediation: RemediationSchema,
});

export type Finding = z.infer<typeof FindingSchema>;

export const GraphNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** Null when a package is reached by a chain but carries no finding itself. */
  severity: SeveritySchema.nullable(),
});

export type GraphNode = z.infer<typeof GraphNodeSchema>;

/**
 * One relation exists in this graph: `from` is introduced by `to`. An edge kind
 * discriminator would carry a single value, so there is none.
 */
export const GraphEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const DependencyGraphSchema = z.object({
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  /** Required, so no graph can be served without saying how it was built. */
  derivation: DerivationSchema,
});

export type DependencyGraph = z.infer<typeof DependencyGraphSchema>;

/**
 * The payload contract's own identity. It is not the npm report's
 * `auditReportVersion` and not the package version: both sides must agree on
 * this wire shape even when their releases differ.
 *
 * 2 added `sources`, a required field, so a version-1 payload is refused rather
 * than read as if it had no provenance. 3 made two descriptor fields unions of a
 * value and an unknown, so a version-2 payload is refused rather than read as if
 * `null` were the only way to say a value is missing. 4 added `graph.derivation`,
 * so a version-3 payload is refused rather than read as a graph of unknown origin.
 * 5 added `sources[].digest`, so a version-4 payload is refused rather than read
 * as an artifact with no identity. 6 added `timestamps`, so a version-5 payload is
 * refused rather than read as a report whose times are all one unnamed instant.
 * 7 replaced each finding's `fix` with `remediation`, so a version-6 payload is
 * refused rather than read as a state this contract cannot name.
 * 8 added `context`, so a version-7 payload is refused rather than read as an
 * audit whose coverage is unstated everywhere the reader looks.
 * 9 added `lifecycle`, so a version-8 payload is refused rather than read as an
 * audit whose maintenance evidence is unstated everywhere the reader looks.
 * 10 added `exceptions`, so a version-9 payload is refused rather than read as
 * an audit with no accepted-risk evidence between the host and the page.
 * 11 added `verification`, `comparison`, and `outcomes`, so a version-10
 * payload is refused rather than read as an audit with no post-remediation
 * evidence between the host and the page.
 * 12 added `resolvedTree`, so a version-11 payload is refused rather than read
 * as an audit with no installed-tree map between the host and the page.
 */
export const PAYLOAD_SCHEMA_VERSION = 12;

export const PayloadSchema = z.object({
  schemaVersion: z.literal(PAYLOAD_SCHEMA_VERSION),
  /**
   * The artifacts this payload was built from, in the order they were supplied.
   * At least one, because a payload with no stated origin is the ambiguity this
   * field exists to remove.
   */
  sources: z.array(SourceDescriptorSchema).min(1),
  /**
   * What the audit said it covered, or null when no context artifact was
   * supplied. The null is an absence of an artifact, which is a different claim
   * from a context whose fields are unknown: that artifact exists and says what
   * it could not state.
   */
  context: ContextSchema.nullable(),
  /**
   * What the optional lifecycle artifact said, or null when none was supplied.
   * Null is the absence of an artifact; unavailable is an artifact that was
   * supplied and could not be read. The page must not conflate them, so the
   * payload cannot either.
   */
  lifecycle: LifecycleEvidenceSchema.nullable(),
  /**
   * What the optional exception artifact asserted, or null when none was
   * supplied. Null, available, and unavailable are three claims: no input, an
   * admissible artifact, and a supplied artifact that could not be used. An
   * accepted finding is never encoded as remediation by this field.
   */
  exceptions: ExceptionEvidenceSchema.nullable(),
  /**
   * What the optional verification artifact observed, or null when none was
   * supplied. Unavailable is a supplied artifact that could not be used. A
   * check never becomes proof that the project is safe.
   */
  verification: VerificationEvidenceSchema.nullable(),
  /**
   * How the optional previous audit report compares with this one, or null when
   * no previous report was supplied. Unavailable is a supplied report that
   * could not be read.
   */
  comparison: ComparisonEvidenceSchema.nullable(),
  /**
   * Derived outcomes for findings when verification or comparison evidence is
   * present. Empty when neither was supplied; always a separate list so no
   * finding's own severity or remediation is altered.
   */
  outcomes: z.array(OutcomeEntrySchema),
  /**
   * What the optional resolved-tree artifact reported, or null when none was
   * supplied. This map stays separate from the audit-derived graph; neither
   * replaces the other. Unavailable is a supplied artifact that could not be
   * used, and the audit still renders.
   */
  resolvedTree: ResolvedTreeEvidenceSchema.nullable(),
  timestamps: TimestampsSchema,
  metadata: MetadataSchema,
  findings: z.array(FindingSchema),
  graph: DependencyGraphSchema,
});

export type Payload = z.infer<typeof PayloadSchema>;

export type PayloadDecodeFailure =
  | {
      kind: "version";
      /** What the payload claimed, or undefined when the field was absent. */
      received: unknown;
      supported: typeof PAYLOAD_SCHEMA_VERSION;
    }
  | { kind: "shape"; paths: string[] };

export type PayloadDecodeResult =
  | { success: true; payload: Payload }
  | { success: false; error: PayloadDecodeFailure };

const MAX_REPORTED_PATHS = 3;

const statedVersion = (input: object): unknown =>
  "schemaVersion" in input ? input.schemaVersion : undefined;

/**
 * Compatibility is decided before report contents are accepted, so an
 * incompatible payload never reaches a reader as an empty report. The check is
 * exact: no coercion, and an absent version is a mismatch rather than a
 * legacy default.
 */
export const decodePayload = (input: unknown): PayloadDecodeResult => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { success: false, error: { kind: "shape", paths: ["(root)"] } };
  }

  const received = statedVersion(input);

  if (received !== PAYLOAD_SCHEMA_VERSION) {
    return {
      success: false,
      error: { kind: "version", received, supported: PAYLOAD_SCHEMA_VERSION },
    };
  }

  const parsed = PayloadSchema.safeParse(input);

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

  return { success: true, payload: parsed.data };
};
