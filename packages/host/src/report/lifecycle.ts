import { basename } from "node:path";
import {
  decodeLifecycle,
  isSafeLabel,
  LIFECYCLE_LIMITS,
  LIFECYCLE_SCHEMA_VERSION,
  type Lifecycle,
  type LifecycleEvidence,
  type LifecycleFailure,
  type LifecycleUnavailable,
} from "@npm-audit-visualizer/contract";
import {
  type AlignmentFinding,
  alignLifecycle,
  COMPARISON_BUDGET,
} from "./lifecycle-align.js";
import { type RangeRelationFn, relateRanges } from "./range-relation.js";
import {
  describeFileFailure,
  type FileReadFailure,
  readJsonFile,
} from "./read.js";

export type LifecycleReadFailure =
  | FileReadFailure
  | { kind: "not-a-lifecycle"; source: string; paths: string[] }
  | {
      kind: "unsupported-version";
      source: string;
      found: string;
      supported: number;
    };

export type LifecycleReadResult =
  | { ok: true; lifecycle: Lifecycle; digest: string }
  | { ok: false; failure: LifecycleReadFailure };

/**
 * Reads the optional lifecycle artifact inside the same byte cap the contract
 * states, and decides its version before its shape. Every way this can fail is
 * returned as a named failure rather than thrown: a failed optional artifact
 * must leave the audit standing.
 */
export const readLifecycle = async (
  filePath: string,
): Promise<LifecycleReadResult> => {
  const file = await readJsonFile(filePath, {
    maxBytes: LIFECYCLE_LIMITS.bytes,
  });

  if (!file.ok) {
    return file;
  }

  const decoded = decodeLifecycle(file.raw);

  if (decoded.success) {
    return { ok: true, lifecycle: decoded.lifecycle, digest: file.digest };
  }

  return decoded.error.kind === "version"
    ? {
        ok: false,
        failure: {
          kind: "unsupported-version",
          source: filePath,
          found: String(decoded.error.received),
          supported: LIFECYCLE_SCHEMA_VERSION,
        },
      }
    : {
        ok: false,
        failure: {
          kind: "not-a-lifecycle",
          source: filePath,
          paths: decoded.error.paths,
        },
      };
};

export type LifecycleBindFailure = {
  kind: "digest-mismatch";
  source: string;
  stated: string;
  found: string;
};

export type LifecycleBindResult =
  | { ok: true; lifecycle: Lifecycle }
  | { ok: false; failure: LifecycleBindFailure };

export const bindLifecycle = (
  lifecycle: Lifecycle,
  source: string,
  reportDigest: string,
): LifecycleBindResult =>
  lifecycle.reportDigest === reportDigest
    ? { ok: true, lifecycle }
    : {
        ok: false,
        failure: {
          kind: "digest-mismatch",
          source,
          stated: lifecycle.reportDigest,
          found: reportDigest,
        },
      };

/**
 * The page names an artifact by its file name, never by the directory above
 * it. A caller that passes a directory or an oversized name still gets a
 * displayable label rather than a path.
 */
export const artifactLabelOf = (filePath: string): string => {
  const candidate = basename(filePath);
  return isSafeLabel(candidate) ? candidate : "lifecycle artifact";
};

const detailOfReadFailure = (
  failure: LifecycleReadFailure,
  label: string,
): string => {
  switch (failure.kind) {
    case "not-a-lifecycle":
      return `${label} is not a lifecycle artifact. Could not read: ${failure.paths.join(", ")}.`;
    case "unsupported-version":
      return `${label} is lifecycle schema version ${failure.found}. This tool reads version ${failure.supported}.`;
    default:
      return describeFileFailure({ ...failure, source: label });
  }
};

const detailOfBindFailure = (
  failure: LifecycleBindFailure,
  label: string,
): string =>
  `${label} describes the audit report ${failure.stated}, and this run's report is ${failure.found}. The lifecycle evidence is refused rather than attached to a report it does not describe.`;

const unavailable = (
  label: string,
  failure: LifecycleFailure,
): LifecycleUnavailable => ({
  status: "unavailable",
  artifactLabel: label,
  failure,
});

export type LifecycleOutcome = {
  evidence: LifecycleEvidence | null;
  warning: string | null;
};

/**
 * The whole optional path in one place: read, decode, bind, align. No lifecycle
 * failure throws and none prevents the audit from being served. Null means the
 * caller supplied no artifact and the evidence is absent, which is a different
 * outcome from every unavailable result here.
 */
export const acquireLifecycle = async (
  filePath: string | null,
  findings: readonly AlignmentFinding[],
  reportDigest: string,
  relate: RangeRelationFn = relateRanges,
  budget: number = COMPARISON_BUDGET,
): Promise<LifecycleOutcome> => {
  if (filePath === null) {
    return { evidence: null, warning: null };
  }

  const label = artifactLabelOf(filePath);
  const warn = (evidence: LifecycleUnavailable): LifecycleOutcome => ({
    evidence,
    warning: `Lifecycle evidence is unavailable. ${evidence.failure.detail}`,
  });

  const file = await readLifecycle(filePath);

  if (!file.ok) {
    const failure = file.failure;

    switch (failure.kind) {
      case "missing":
        return warn(
          unavailable(label, {
            kind: "missing",
            detail: detailOfReadFailure(failure, label),
          }),
        );
      case "unreadable":
      case "not-json":
        return warn(
          unavailable(label, {
            kind: failure.kind,
            detail: detailOfReadFailure(failure, label),
          }),
        );
      case "not-a-lifecycle":
        return warn(
          unavailable(label, {
            kind: "not-a-lifecycle",
            detail: detailOfReadFailure(failure, label),
          }),
        );
      case "unsupported-version":
        return warn(
          unavailable(label, {
            kind: "unsupported-version",
            detail: detailOfReadFailure(failure, label),
          }),
        );
    }
  }

  const bound = bindLifecycle(file.lifecycle, filePath, reportDigest);

  if (!bound.ok) {
    return warn(
      unavailable(label, {
        kind: "digest-mismatch",
        detail: detailOfBindFailure(bound.failure, label),
      }),
    );
  }

  const aligned = alignLifecycle(findings, bound.lifecycle, relate, budget);

  if (!aligned.ok) {
    return warn(
      unavailable(label, {
        kind: "comparison-limit",
        detail: `${label} needs more than ${aligned.failure.limit} range comparisons. The lifecycle evidence is not shown in part.`,
      }),
    );
  }

  return {
    evidence: {
      status: "available",
      artifact: bound.lifecycle,
      alignment: aligned.alignment,
    },
    warning: null,
  };
};
