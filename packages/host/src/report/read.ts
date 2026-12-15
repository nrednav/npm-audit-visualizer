import { open, readFile } from "node:fs/promises";
import {
  type AuditReport,
  AuditReportSchema,
  SUPPORTED_AUDIT_REPORT_VERSION,
} from "@npm-audit-visualizer/contract";
import { digestOf } from "./identity.js";

/**
 * The failures any artifact read from a file can meet before its own shape is
 * considered. Every reader shares this set, so a missing file or unreadable
 * JSON is described the same way whichever artifact was asked for.
 */
export type FileReadFailure =
  | { kind: "missing"; source: string }
  | { kind: "unreadable"; source: string; reason: string }
  | { kind: "not-json"; source: string; reason: string };

export type ReadFailure =
  | FileReadFailure
  | { kind: "not-a-report"; source: string; paths: string[] }
  | {
      kind: "unsupported-version";
      source: string;
      found: string;
      supported: number;
    };

export type ParseFailure = Extract<
  ReadFailure,
  { kind: "not-json" | "not-a-report" | "unsupported-version" }
>;

export type TextFileResult =
  | { ok: true; text: string; digest: string }
  | { ok: false; failure: FileReadFailure };

export type JsonFileResult =
  | { ok: true; raw: unknown; digest: string }
  | { ok: false; failure: FileReadFailure };

export type ParseResult =
  | { ok: true; report: AuditReport }
  | { ok: false; failure: ParseFailure };

export type ReadResult =
  | { ok: true; report: AuditReport; digest: string }
  | { ok: false; failure: ReadFailure };

const MAX_REPORTED_PATHS = 3;

const errorCode = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  const code = (error as { code: unknown }).code;

  return typeof code === "string" ? code : undefined;
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const describeFileError = (source: string, error: unknown): FileReadFailure => {
  const code = errorCode(error);

  if (code === "ENOENT") {
    return { kind: "missing", source };
  }

  if (code === "EISDIR") {
    return { kind: "unreadable", source, reason: "it is a directory" };
  }

  if (code === "EACCES" || code === "EPERM") {
    return { kind: "unreadable", source, reason: "permission denied" };
  }

  if (code === "EFBIG") {
    return { kind: "unreadable", source, reason: errorMessage(error) };
  }

  return {
    kind: "unreadable",
    source,
    reason: code === undefined ? errorMessage(error) : code,
  };
};

const parseJson = (
  text: string,
  source: string,
):
  | { ok: true; raw: unknown }
  | { ok: false; failure: Extract<ReadFailure, { kind: "not-json" }> } => {
  try {
    return { ok: true, raw: JSON.parse(text) as unknown };
  } catch (error) {
    return {
      ok: false,
      failure: { kind: "not-json", source, reason: errorMessage(error) },
    };
  }
};

/**
 * The report's own shape, checked after its bytes have been decoded. Both entry
 * points call this, so a file and a process cannot disagree about what a report
 * is.
 */
const checkReport = (raw: unknown, source: string): ParseResult => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      failure: { kind: "not-a-report", source, paths: ["(root)"] },
    };
  }

  const version = (raw as Record<string, unknown>).auditReportVersion;

  if (version !== SUPPORTED_AUDIT_REPORT_VERSION) {
    return {
      ok: false,
      failure: {
        kind: "unsupported-version",
        source,
        found: String(version),
        supported: SUPPORTED_AUDIT_REPORT_VERSION,
      },
    };
  }

  const report = AuditReportSchema.safeParse(raw);

  if (!report.success) {
    return {
      ok: false,
      failure: {
        kind: "not-a-report",
        source,
        paths: report.error.issues
          .slice(0, MAX_REPORTED_PATHS)
          .map((issue) => issue.path.join(".") || "(root)"),
      },
    };
  }

  return { ok: true, report: report.data };
};

/**
 * One parser for every report source. File reading and process execution only
 * differ in how they obtain the text, so validation cannot drift between them.
 */
export const parseReport = (text: string, source: string): ParseResult => {
  const parsed = parseJson(text, source);

  return parsed.ok ? checkReport(parsed.raw, source) : parsed;
};

/**
 * The bytes are read once, hashed, and decoded only to be parsed. Reading as
 * text first would hash the decoded string, which is not what is on disk.
 *
 * The digest is returned beside the parsed value rather than inside it, because
 * the digest belongs to the bytes and the parse does not.
 */
export type ReadJsonOptions = {
  /**
   * The most bytes this read will consume. The bytes are read through one
   * handle into a buffer of this size plus one, so a file that grows between
   * a stat and a read cannot bring more into memory than the cap.
   */
  maxBytes?: number;
};

const readBounded = async (
  filePath: string,
  maxBytes: number,
): Promise<Uint8Array> => {
  const handle = await open(filePath, "r");

  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let filled = 0;

    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        filled,
        buffer.length - filled,
        null,
      );
      if (bytesRead === 0) {
        break;
      }
      filled += bytesRead;
    }

    if (filled > maxBytes) {
      const error = new Error(
        `it is larger than ${maxBytes} bytes`,
      ) as NodeJS.ErrnoException;
      error.code = "EFBIG";
      throw error;
    }

    return buffer.subarray(0, filled);
  } finally {
    await handle.close();
  }
};

/**
 * Bytes are read once under the stated cap and returned as text with the
 * digest of those bytes. Parsing is left to the caller, so a JSONC or YAML
 * artifact shares the same file-failure vocabulary without JSON.parse.
 */
export const readTextFile = async (
  filePath: string,
  options: ReadJsonOptions = {},
): Promise<TextFileResult> => {
  let bytes: Uint8Array;

  try {
    bytes =
      options.maxBytes === undefined
        ? await readFile(filePath)
        : await readBounded(filePath, options.maxBytes);
  } catch (error) {
    return { ok: false, failure: describeFileError(filePath, error) };
  }

  return {
    ok: true,
    text: Buffer.from(bytes).toString("utf8"),
    digest: digestOf(bytes),
  };
};

export const readJsonFile = async (
  filePath: string,
  options: ReadJsonOptions = {},
): Promise<JsonFileResult> => {
  const file = await readTextFile(filePath, options);

  if (!file.ok) {
    return file;
  }

  const parsed = parseJson(file.text, filePath);

  return parsed.ok
    ? { ok: true, raw: parsed.raw, digest: file.digest }
    : parsed;
};

export const readReport = async (
  filePath: string,
  options: ReadJsonOptions = {},
): Promise<ReadResult> => {
  const file = await readJsonFile(filePath, options);

  if (!file.ok) {
    return file;
  }

  const checked = checkReport(file.raw, filePath);

  return checked.ok ? { ...checked, digest: file.digest } : checked;
};

/**
 * The three sentences every artifact read from a file can need. They name the
 * source and the reason, and nothing else, so each artifact's own description
 * adds only what is specific to it.
 */
export const describeFileFailure = (failure: FileReadFailure): string => {
  switch (failure.kind) {
    case "missing":
      return `No file exists at ${failure.source}.`;
    case "unreadable":
      return `Cannot read ${failure.source}: ${failure.reason}.`;
    case "not-json":
      return `${failure.source} is not valid JSON: ${failure.reason}`;
  }
};

/**
 * One sentence per failure kind, so that "not a report" can never be mistaken
 * for "a report with no findings".
 */
export const describeReadFailure = (failure: ReadFailure): string => {
  switch (failure.kind) {
    case "missing":
      return `${describeFileFailure(failure)} Pass the path of a report written by "npm audit --json > report.json".`;
    case "unreadable":
    case "not-json":
      return describeFileFailure(failure);
    case "not-a-report":
      return `${failure.source} is not an npm audit report. Could not read: ${failure.paths.join(", ")}.`;
    case "unsupported-version":
      return `${failure.source} is audit report version ${failure.found}. This tool reads version ${failure.supported}.`;
  }
};
