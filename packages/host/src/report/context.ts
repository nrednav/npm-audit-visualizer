import {
  CONTEXT_SCHEMA_VERSION,
  type Context,
  decodeContext,
} from "@npm-audit-visualizer/contract";
import {
  describeFileFailure,
  type FileReadFailure,
  readJsonFile,
} from "./read.js";

export type ContextReadFailure =
  | FileReadFailure
  | { kind: "not-a-context"; source: string; paths: string[] }
  | {
      kind: "unsupported-version";
      source: string;
      found: string;
      supported: number;
    };

export type ContextReadResult =
  | { ok: true; context: Context }
  | { ok: false; failure: ContextReadFailure };

/**
 * The artifact's own version is decided before its shape, and both are decided
 * before it is compared to anything. A context written to a later shape is
 * refused by name, so a producer cannot have its new statements dropped and the
 * remainder read as if it were complete.
 */
export const readContext = async (
  filePath: string,
): Promise<ContextReadResult> => {
  const file = await readJsonFile(filePath);

  if (!file.ok) {
    return file;
  }

  const decoded = decodeContext(file.raw);

  if (decoded.success) {
    return { ok: true, context: decoded.context };
  }

  return decoded.error.kind === "version"
    ? {
        ok: false,
        failure: {
          kind: "unsupported-version",
          source: filePath,
          found: String(decoded.error.received),
          supported: CONTEXT_SCHEMA_VERSION,
        },
      }
    : {
        ok: false,
        failure: {
          kind: "not-a-context",
          source: filePath,
          paths: decoded.error.paths,
        },
      };
};

export type ContextBindFailure = {
  kind: "digest-mismatch";
  source: string;
  /** The report the artifact says it is about. */
  stated: string;
  /** The report this run actually read or produced. */
  found: string;
};

export type ContextBindResult =
  | { ok: true; context: Context }
  | { ok: false; failure: ContextBindFailure };

/**
 * A context is admitted only for the report it names. Comparing the stated
 * digest to the report's own is the whole point of the artifact: without it a
 * context describes whichever report happened to be read next to it, which is
 * the silent attachment that makes a stale statement look current.
 */
export const bindContext = (
  context: Context,
  source: string,
  reportDigest: string,
): ContextBindResult =>
  context.reportDigest === reportDigest
    ? { ok: true, context }
    : {
        ok: false,
        failure: {
          kind: "digest-mismatch",
          source,
          stated: context.reportDigest,
          found: reportDigest,
        },
      };

export const describeContextReadFailure = (
  failure: ContextReadFailure,
): string => {
  switch (failure.kind) {
    case "not-a-context":
      return `${failure.source} is not an audit context. Could not read: ${failure.paths.join(", ")}.`;
    case "unsupported-version":
      return `${failure.source} is context schema version ${failure.found}. This tool reads version ${failure.supported}.`;
    case "missing":
      return `${describeFileFailure(failure)} A context artifact is written by the producer that ran the audit. Pass its path with --context, or run without one.`;
    default:
      return describeFileFailure(failure);
  }
};

/**
 * Both digests are shown in full. A prefix would look tidier and would leave the
 * reader unable to match the value against the report they hold, which is the
 * one thing this sentence exists for.
 */
export const describeContextBindFailure = (
  failure: ContextBindFailure,
): string =>
  `${failure.source} is about the report ${failure.stated}, and this run's report is ${failure.found}. The context is refused rather than attached to a report it does not describe.`;
