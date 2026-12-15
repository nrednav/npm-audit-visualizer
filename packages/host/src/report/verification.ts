import { basename } from "node:path";
import {
  decodeVerificationArtifact,
  isSafeLabel,
  VERIFICATION_LIMITS,
  VERIFICATION_SCHEMA_VERSION,
  type VerificationArtifact,
  type VerificationEvidence,
  type VerificationUnavailable,
} from "@npm-audit-visualizer/contract";
import {
  describeFileFailure,
  type FileReadFailure,
  readTextFile,
} from "./read.js";

export type VerificationReadFailure =
  | FileReadFailure
  | { kind: "not-a-verification-evidence"; source: string; paths: string[] }
  | {
      kind: "unsupported-version";
      source: string;
      found: string;
      supported: number;
    };

export type VerificationReadResult =
  | { ok: true; artifact: VerificationArtifact }
  | { ok: false; failure: VerificationReadFailure };

export type VerificationBindFailure = {
  kind: "digest-mismatch";
  scope: "report" | "comparison";
  source: string;
  stated: string;
  statedPrevious: string | null;
  found: string;
  foundPrevious: string | null;
};

export type VerificationBindResult =
  | { ok: true; artifact: VerificationArtifact }
  | { ok: false; failure: VerificationBindFailure };

const SAFE_FALLBACK_LABEL = "verification artifact";

/**
 * The page names an artifact by its file name, never by its directory. A
 * caller that passes a directory-shaped or oversized name still gets a
 * displayable label rather than a path.
 */
export const verificationLabelOf = (filePath: string): string => {
  const candidate = basename(filePath);

  return isSafeLabel(candidate) ? candidate : SAFE_FALLBACK_LABEL;
};

export const readVerificationArtifact = async (
  filePath: string,
): Promise<VerificationReadResult> => {
  const file = await readTextFile(filePath, {
    maxBytes: VERIFICATION_LIMITS.bytes,
  });

  if (!file.ok) {
    return file;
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

  const decoded = decodeVerificationArtifact(raw);

  if (decoded.success) {
    return { ok: true, artifact: decoded.artifact };
  }

  return decoded.error.kind === "version"
    ? {
        ok: false,
        failure: {
          kind: "unsupported-version",
          source: filePath,
          found: String(decoded.error.received),
          supported: VERIFICATION_SCHEMA_VERSION,
        },
      }
    : {
        ok: false,
        failure: {
          kind: "not-a-verification-evidence",
          source: filePath,
          paths: decoded.error.paths,
        },
      };
};

/**
 * A report-scoped subject binds only to its exact report digest. A
 * comparison-scoped subject binds only when both the current and previous
 * report digests match; without a previous report it cannot bind. Mismatches
 * are refused rather than attached.
 */
export const bindVerificationSubject = (
  artifact: VerificationArtifact,
  source: string,
  reportDigest: string,
  previousDigest: string | null,
): VerificationBindResult => {
  if (artifact.subject.kind === "report") {
    return artifact.subject.digest === reportDigest
      ? { ok: true, artifact }
      : {
          ok: false,
          failure: {
            kind: "digest-mismatch",
            scope: "report",
            source,
            stated: artifact.subject.digest,
            statedPrevious: null,
            found: reportDigest,
            foundPrevious: previousDigest,
          },
        };
  }

  const matches =
    artifact.subject.reportDigest === reportDigest &&
    previousDigest !== null &&
    artifact.subject.previousReportDigest === previousDigest;

  return matches
    ? { ok: true, artifact }
    : {
        ok: false,
        failure: {
          kind: "digest-mismatch",
          scope: "comparison",
          source,
          stated: artifact.subject.reportDigest,
          statedPrevious: artifact.subject.previousReportDigest,
          found: reportDigest,
          foundPrevious: previousDigest,
        },
      };
};

const MAX_DETAIL_LENGTH = VERIFICATION_LIMITS.detail;

const boundedDetail = (detail: string): string =>
  detail.length <= MAX_DETAIL_LENGTH
    ? detail
    : `${detail.slice(0, MAX_DETAIL_LENGTH - 3)}...`;

const detailOfReadFailure = (
  failure: VerificationReadFailure,
  label: string,
): string => {
  switch (failure.kind) {
    case "not-a-verification-evidence":
      return `${label} is not a verification artifact. Could not read: ${failure.paths.join(", ")}.`;
    case "unsupported-version":
      return `${label} is verification schema version ${failure.found}. This tool reads version ${failure.supported}.`;
    case "not-json":
      return `${label} could not be parsed: ${failure.reason}`;
    case "missing":
    case "unreadable":
      return describeFileFailure({ ...failure, source: label });
  }
};

const detailOfBindFailure = (
  failure: VerificationBindFailure,
  label: string,
): string => {
  if (failure.scope === "comparison") {
    return `${label} describes comparison set ${failure.stated} with previous report ${failure.statedPrevious ?? "not stated"}, while this run has report ${failure.found} and previous report ${failure.foundPrevious ?? "not supplied"}. The verification evidence is refused rather than attached to reports it does not describe.`;
  }

  return `${label} describes the audit report ${failure.stated}, and this run's report is ${failure.found}. The verification evidence is refused rather than attached to a report it does not describe.`;
};

const unavailable = (
  label: string,
  failure: VerificationUnavailable["failure"],
): VerificationUnavailable => ({
  status: "unavailable",
  artifactLabel: label,
  failure,
});

export type VerificationOutcome = {
  evidence: VerificationEvidence | null;
  warning: string | null;
};

/**
 * The whole optional path: read, decode, bind. No verification failure throws
 * and none prevents the audit from being served. Null means no artifact was
 * supplied, which is distinct from every unavailable outcome.
 */
export const acquireVerification = async (
  filePath: string | null,
  reportDigest: string,
  previousDigest: string | null,
): Promise<VerificationOutcome> => {
  if (filePath === null) {
    return { evidence: null, warning: null };
  }

  const label = verificationLabelOf(filePath);
  const warn = (evidence: VerificationUnavailable): VerificationOutcome => ({
    evidence,
    warning: `Verification evidence is unavailable. ${evidence.failure.detail}`,
  });

  const file = await readVerificationArtifact(filePath);

  if (!file.ok) {
    const failure = file.failure;

    switch (failure.kind) {
      case "missing":
      case "unreadable":
      case "not-json":
      case "not-a-verification-evidence":
      case "unsupported-version":
        return warn(
          unavailable(label, {
            kind: failure.kind,
            detail: boundedDetail(detailOfReadFailure(failure, label)),
          }),
        );
    }
  }

  const bound = bindVerificationSubject(
    file.artifact,
    filePath,
    reportDigest,
    previousDigest,
  );

  if (!bound.ok) {
    return warn(
      unavailable(label, {
        kind: "digest-mismatch",
        detail: boundedDetail(detailOfBindFailure(bound.failure, label)),
      }),
    );
  }

  return {
    evidence: { status: "available", artifact: bound.artifact },
    warning: null,
  };
};
