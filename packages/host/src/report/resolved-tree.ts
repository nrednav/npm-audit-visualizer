import { basename } from "node:path";
import {
  type AlignmentAmbiguityReason,
  decodeResolvedTree,
  type FindingTreeAlignment,
  isSafeLabel,
  isUnknown,
  RESOLVED_TREE_LIMITS,
  RESOLVED_TREE_SCHEMA_VERSION,
  type ResolvedTreeAlignment,
  type ResolvedTreeArtifact,
  type ResolvedTreeEvidence,
  type ResolvedTreeFailure,
  type ResolvedTreeUnavailable,
} from "@npm-audit-visualizer/contract";
import semver from "semver";
import {
  describeFileFailure,
  type FileReadFailure,
  readJsonFile,
} from "./read.js";

export type ResolvedTreeReadFailure =
  | FileReadFailure
  | { kind: "not-a-resolved-tree"; source: string; paths: string[] }
  | {
      kind: "unsupported-version";
      source: string;
      found: string;
      supported: number;
    };

export type ResolvedTreeReadResult =
  | { ok: true; artifact: ResolvedTreeArtifact; digest: string }
  | { ok: false; failure: ResolvedTreeReadFailure };

const SEMVER_OPTIONS = { includePrerelease: true } as const;

/**
 * Reads the optional resolved-tree artifact under the byte cap the contract
 * states, deciding its version before its shape. Every failure is a named
 * result: a failed optional artifact must leave the audit standing.
 */
export const readResolvedTreeArtifact = async (
  filePath: string,
): Promise<ResolvedTreeReadResult> => {
  const file = await readJsonFile(filePath, {
    maxBytes: RESOLVED_TREE_LIMITS.bytes,
  });

  if (!file.ok) {
    return file;
  }

  const decoded = decodeResolvedTree(file.raw);

  if (decoded.success) {
    return { ok: true, artifact: decoded.tree, digest: file.digest };
  }

  return decoded.error.kind === "version"
    ? {
        ok: false,
        failure: {
          kind: "unsupported-version",
          source: filePath,
          found: String(decoded.error.received),
          supported: RESOLVED_TREE_SCHEMA_VERSION,
        },
      }
    : {
        ok: false,
        failure: {
          kind: "not-a-resolved-tree",
          source: filePath,
          paths: decoded.error.paths,
        },
      };
};

export type ResolvedTreeBindFailure = {
  kind: "digest-mismatch";
  source: string;
  stated: string;
  found: string;
};

export type ResolvedTreeBindResult =
  | { ok: true; artifact: ResolvedTreeArtifact }
  | { ok: false; failure: ResolvedTreeBindFailure };

export const bindResolvedTree = (
  artifact: ResolvedTreeArtifact,
  source: string,
  reportDigest: string,
): ResolvedTreeBindResult =>
  artifact.reportDigest === reportDigest
    ? { ok: true, artifact }
    : {
        ok: false,
        failure: {
          kind: "digest-mismatch",
          source,
          stated: artifact.reportDigest,
          found: reportDigest,
        },
      };

export type AlignmentFinding = {
  id: string;
  name: string;
  range: string;
};

const validateRange = (range: string): AlignmentAmbiguityReason | null => {
  if (range.trim() === "") {
    return "range-empty";
  }

  try {
    return semver.validRange(range, SEMVER_OPTIONS) === null
      ? "range-unreadable"
      : null;
  } catch {
    return "range-unreadable";
  }
};

const satisfies = (version: string, range: string): boolean | null => {
  try {
    return semver.satisfies(version, range, SEMVER_OPTIONS);
  } catch {
    return null;
  }
};

/**
 * Aligns every reported finding to the installed instances of the same package
 * whose version falls inside the finding's vulnerable range. Anything that
 * cannot be decided stays named as ambiguous, unmatched, or version-mismatched;
 * no match is forced.
 */
export const alignResolvedTree = (
  findings: readonly AlignmentFinding[],
  artifact: ResolvedTreeArtifact,
): ResolvedTreeAlignment => {
  const byName = new Map<string, ResolvedTreeArtifact["instances"]>();
  for (const instance of artifact.instances) {
    const named = byName.get(instance.name);
    if (named === undefined) {
      byName.set(instance.name, [instance]);
    } else {
      named.push(instance);
    }
  }

  const aligned: Record<string, FindingTreeAlignment> = {};

  for (const finding of findings) {
    const candidates = byName.get(finding.name) ?? [];

    if (candidates.length === 0) {
      aligned[finding.id] = { state: "unmatched" };
      continue;
    }

    const rangeProblem = validateRange(finding.range);

    if (rangeProblem !== null) {
      aligned[finding.id] = {
        state: "ambiguous",
        candidates: candidates.map((instance) => instance.id).sort(),
        reason: rangeProblem,
      };
      continue;
    }

    const unknownVersion = candidates.find((instance) =>
      isUnknown(instance.version),
    );

    if (unknownVersion !== undefined) {
      aligned[finding.id] = {
        state: "ambiguous",
        candidates: candidates.map((instance) => instance.id).sort(),
        reason: "version-unknown",
      };
      continue;
    }

    const matched: string[] = [];
    const outsideRange: string[] = [];

    for (const instance of candidates) {
      if (isUnknown(instance.version)) continue;
      const inRange = satisfies(instance.version, finding.range);
      if (inRange === null) {
        matched.length = 0;
        outsideRange.length = 0;
        aligned[finding.id] = {
          state: "ambiguous",
          candidates: candidates.map((item) => item.id).sort(),
          reason: "range-unreadable",
        };
        break;
      }
      if (inRange) {
        matched.push(instance.id);
      } else {
        outsideRange.push(instance.id);
      }
    }

    if (aligned[finding.id] !== undefined) {
      continue;
    }

    if (matched.length > 0) {
      aligned[finding.id] = {
        state: "aligned",
        instances: matched.sort(),
        outsideRange: outsideRange.sort(),
      };
    } else {
      aligned[finding.id] = {
        state: "version-mismatched",
        instances: candidates.map((instance) => instance.id).sort(),
      };
    }
  }

  return { findings: aligned };
};

export type ResolvedTreeOutcome = {
  evidence: ResolvedTreeEvidence | null;
  warning: string | null;
};

const SAFE_FALLBACK_LABEL = "resolved tree artifact";

export const resolvedTreeLabelOf = (filePath: string): string => {
  const candidate = basename(filePath);
  return isSafeLabel(candidate) ? candidate : SAFE_FALLBACK_LABEL;
};

const detailOfReadFailure = (
  failure: ResolvedTreeReadFailure,
  label: string,
): string => {
  switch (failure.kind) {
    case "not-a-resolved-tree":
      return `${label} is not a resolved-tree artifact. Could not read: ${failure.paths.join(", ")}.`;
    case "unsupported-version":
      return `${label} is resolved-tree schema version ${failure.found}. This tool reads version ${failure.supported}.`;
    default:
      return describeFileFailure({ ...failure, source: label });
  }
};

const detailOfBindFailure = (
  failure: ResolvedTreeBindFailure,
  label: string,
): string =>
  `${label} describes the audit report ${failure.stated}, and this run's report is ${failure.found}. The resolved-tree evidence is refused rather than attached to a report it does not describe.`;

const unavailable = (
  label: string,
  failure: ResolvedTreeFailure,
): ResolvedTreeUnavailable => ({
  status: "unavailable",
  artifactLabel: label,
  failure,
});

/**
 * The whole optional path: read, decode, bind, align. No failure throws and
 * none prevents the audit from being served. Null means no artifact was
 * supplied, which is distinct from every unavailable result.
 */
export const acquireResolvedTree = async (
  filePath: string | null,
  findings: readonly AlignmentFinding[],
  reportDigest: string,
): Promise<ResolvedTreeOutcome> => {
  if (filePath === null) {
    return { evidence: null, warning: null };
  }

  const label = resolvedTreeLabelOf(filePath);
  const warn = (evidence: ResolvedTreeUnavailable): ResolvedTreeOutcome => ({
    evidence,
    warning: `Resolved-tree evidence is unavailable. ${evidence.failure.detail}`,
  });

  const file = await readResolvedTreeArtifact(filePath);

  if (!file.ok) {
    const failure = file.failure;

    switch (failure.kind) {
      case "missing":
      case "unreadable":
      case "not-json":
      case "not-a-resolved-tree":
      case "unsupported-version":
        return warn(
          unavailable(label, {
            kind: failure.kind,
            detail: detailOfReadFailure(failure, label),
          }),
        );
    }
  }

  const bound = bindResolvedTree(file.artifact, filePath, reportDigest);

  if (!bound.ok) {
    return warn(
      unavailable(label, {
        kind: "digest-mismatch",
        detail: detailOfBindFailure(bound.failure, label),
      }),
    );
  }

  return {
    evidence: {
      status: "available",
      artifact: bound.artifact,
      alignment: alignResolvedTree(findings, bound.artifact),
    },
    warning: null,
  };
};
