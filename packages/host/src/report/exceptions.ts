import { basename } from "node:path";
import {
  type Advisory,
  type AuditReport,
  decodeExceptionArtifact,
  EXCEPTION_LIMITS,
  EXCEPTION_SCHEMA_VERSION,
  type ExceptionArtifact,
  type ExceptionAvailable,
  type ExceptionEvidence,
  type ExceptionUnavailable,
  isSafeLabel,
} from "@npm-audit-visualizer/contract";
import {
  adapterFormatOf,
  type ExceptionAdapterFormat,
  parseAdapterArtifact,
} from "./exception-adapters.js";
import {
  EXCEPTION_COMPARISON_BUDGET,
  type ExceptionAlignmentFinding,
  evaluateExceptions,
} from "./exception-align.js";
import { type RangeRelationFn, relateRanges } from "./range-relation.js";
import {
  describeFileFailure,
  type FileReadFailure,
  readTextFile,
} from "./read.js";

export type ExceptionReadFailure =
  | FileReadFailure
  | { kind: "not-an-exception-register"; source: string; paths: string[] }
  | {
      kind: "unsupported-version";
      source: string;
      found: string;
      supported: number;
    };

export type ExceptionReadResult =
  | {
      ok: true;
      artifact: ExceptionArtifact;
      format: "canonical" | ExceptionAdapterFormat;
    }
  | { ok: false; failure: ExceptionReadFailure };

export type ExceptionBindFailure = {
  kind: "digest-mismatch";
  source: string;
  stated: string;
  found: string;
};

export type ExceptionBindResult =
  | { ok: true; artifact: ExceptionArtifact }
  | { ok: false; failure: ExceptionBindFailure };

/**
 * The page names an artifact by its file name, never by its directory. A
 * caller that passes a directory-shaped or oversized name still gets a
 * displayable label rather than a path.
 */
export const artifactLabelOf = (filePath: string): string => {
  const candidate = basename(filePath);

  return isSafeLabel(candidate) ? candidate : "exception artifact";
};

const isAdvisory = (entry: unknown): entry is Advisory =>
  typeof entry === "object" && entry !== null;

/**
 * The finding facts the exception matcher needs. Advisories contribute only
 * their URL and numeric source; titles and CWEs are not identity.
 */
export const exceptionFindingsOf = (
  report: AuditReport,
): ExceptionAlignmentFinding[] =>
  Object.entries(report.vulnerabilities).map(([id, vulnerability]) => ({
    id,
    name: vulnerability.name,
    range: vulnerability.range,
    advisories: vulnerability.via.filter(isAdvisory).map((advisory) => ({
      url: advisory.url,
      source: advisory.source,
    })),
  }));

/**
 * Reads one explicitly supplied exception artifact within the contract's byte
 * cap. Adapter format is selected from the path's own file name: .nsprc goes
 * to the YAML reader, audit-ci names go to the JSONC reader, and everything
 * else goes to the canonical JSON decoder. Every failure is named and no
 * partial artifact is returned.
 */
export const readExceptionArtifact = async (
  filePath: string,
): Promise<ExceptionReadResult> => {
  const format = adapterFormatOf(filePath);
  const file = await readTextFile(filePath, {
    maxBytes: EXCEPTION_LIMITS.bytes,
  });

  if (!file.ok) {
    return file;
  }

  if (format !== null) {
    const adapter = parseAdapterArtifact(
      format,
      file.text,
      artifactLabelOf(filePath),
    );

    if (!adapter.ok) {
      return adapter.failure.kind === "not-json"
        ? {
            ok: false,
            failure: {
              kind: "not-json",
              source: filePath,
              reason: adapter.failure.reason,
            },
          }
        : {
            ok: false,
            failure: {
              kind: "not-an-exception-register",
              source: filePath,
              paths: adapter.failure.paths,
            },
          };
    }

    return { ok: true, artifact: adapter.artifact, format };
  }

  let raw: unknown;

  try {
    raw = JSON.parse(file.text) as unknown;
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: "not-json",
        source: filePath,
        reason: error instanceof Error ? error.message : String(error),
      },
    };
  }

  const decoded = decodeExceptionArtifact(raw);

  if (decoded.success) {
    return { ok: true, artifact: decoded.artifact, format: "canonical" };
  }

  return decoded.error.kind === "version"
    ? {
        ok: false,
        failure: {
          kind: "unsupported-version",
          source: filePath,
          found: String(decoded.error.received),
          supported: EXCEPTION_SCHEMA_VERSION,
        },
      }
    : {
        ok: false,
        failure: {
          kind: "not-an-exception-register",
          source: filePath,
          paths: decoded.error.paths,
        },
      };
};

/**
 * A report-scoped subject binds only to its exact report digest. A
 * project-scoped subject is explicitly broader and is admitted, with its scope
 * stated on the page. A mismatch is refused rather than attached.
 */
export const bindExceptionSubject = (
  artifact: ExceptionArtifact,
  source: string,
  reportDigest: string,
): ExceptionBindResult => {
  if (artifact.subject.kind === "project") {
    return { ok: true, artifact };
  }

  return artifact.subject.digest === reportDigest
    ? { ok: true, artifact }
    : {
        ok: false,
        failure: {
          kind: "digest-mismatch",
          source,
          stated: artifact.subject.digest,
          found: reportDigest,
        },
      };
};

const MAX_DETAIL_LENGTH = 400;

const boundedDetail = (detail: string): string =>
  detail.length <= MAX_DETAIL_LENGTH
    ? detail
    : `${detail.slice(0, MAX_DETAIL_LENGTH - 3)}...`;

const detailOfReadFailure = (
  failure: ExceptionReadFailure,
  label: string,
): string => {
  switch (failure.kind) {
    case "not-an-exception-register":
      return `${label} is not an exception artifact. Could not read: ${failure.paths.join(", ")}.`;
    case "unsupported-version":
      return `${label} is exception schema version ${failure.found}. This tool reads version ${failure.supported}.`;
    case "not-json":
      return `${label} could not be parsed: ${failure.reason}`;
    case "missing":
    case "unreadable":
      return describeFileFailure({ ...failure, source: label });
  }
};

const detailOfBindFailure = (
  failure: ExceptionBindFailure,
  label: string,
): string =>
  `${label} describes the audit report ${failure.stated}, and this run's report is ${failure.found}. The exception evidence is refused rather than attached to a report it does not describe.`;

const unavailable = (
  label: string,
  failure: ExceptionUnavailable["failure"],
): ExceptionUnavailable => ({
  status: "unavailable",
  artifactLabel: label,
  failure,
});

export type ExceptionOutcome = {
  evidence: ExceptionEvidence | null;
  warning: string | null;
};

/**
 * The whole optional path in one place: read, decode, bind, align, review.
 * No exception failure throws and none prevents the audit from being served.
 * Null means no artifact was supplied, which is distinct from every
 * unavailable outcome.
 */
export const acquireExceptions = async (
  filePath: string | null,
  findings: readonly ExceptionAlignmentFinding[],
  reportDigest: string,
  now: Date,
  relate: RangeRelationFn = relateRanges,
  budget: number = EXCEPTION_COMPARISON_BUDGET,
): Promise<ExceptionOutcome> => {
  if (filePath === null) {
    return { evidence: null, warning: null };
  }

  const label = artifactLabelOf(filePath);
  const warn = (evidence: ExceptionUnavailable): ExceptionOutcome => ({
    evidence,
    warning: `Exception evidence is unavailable. ${evidence.failure.detail}`,
  });

  const file = await readExceptionArtifact(filePath);

  if (!file.ok) {
    const failure = file.failure;

    switch (failure.kind) {
      case "missing":
      case "unreadable":
      case "not-json":
      case "not-an-exception-register":
      case "unsupported-version":
        return warn(
          unavailable(label, {
            kind: failure.kind,
            detail: boundedDetail(detailOfReadFailure(failure, label)),
          }),
        );
    }
  }

  const bound = bindExceptionSubject(file.artifact, filePath, reportDigest);

  if (!bound.ok) {
    return warn(
      unavailable(label, {
        kind: "digest-mismatch",
        detail: boundedDetail(detailOfBindFailure(bound.failure, label)),
      }),
    );
  }

  const aligned = evaluateExceptions(
    findings,
    bound.artifact,
    relate,
    now,
    budget,
  );

  if (!aligned.ok) {
    return warn(
      unavailable(label, {
        kind: "comparison-limit",
        detail: boundedDetail(
          `${label} needs more than ${aligned.failure.limit} range comparisons. The exception evidence is not shown in part.`,
        ),
      }),
    );
  }

  const evidence: ExceptionAvailable = {
    status: "available",
    artifact: bound.artifact,
    alignment: aligned.alignment,
    evaluatedAt: now.toISOString(),
  };

  return {
    evidence,
    warning: null,
  };
};
