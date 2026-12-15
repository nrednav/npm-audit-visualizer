import { basename } from "node:path";
import {
  EXCEPTION_SCHEMA_VERSION,
  type ExceptionArtifact,
  ExceptionArtifactSchema,
  type ExceptionRecord,
  TimestampSchema,
  type Unknown,
} from "@npm-audit-visualizer/contract";
import {
  type ParseError,
  parse as parseJsonc,
  printParseErrorCode,
} from "jsonc-parser";
import { parse as parseYaml } from "yaml";

export type ExceptionAdapterFormat = "audit-ci" | "nsprc";

export type ExceptionAdapterFailure =
  | { kind: "not-json"; reason: string }
  | { kind: "not-an-exception-register"; paths: string[] };

export type ExceptionAdapterResult =
  | { ok: true; artifact: ExceptionArtifact }
  | { ok: false; failure: ExceptionAdapterFailure };

const MAX_REPORTED_PATHS = 3;

const GHSA_ID = /^GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/i;
const CVE_ID = /^CVE-\d{4}-\d{4,}$/i;
const CWE_ID = /^CWE-\d+$/i;

/**
 * Adapter selection is by the explicitly supplied path's own file name. No
 * hidden-file discovery occurs. Everything else is offered to the canonical
 * decoder.
 */
export const adapterFormatOf = (
  filePath: string,
): ExceptionAdapterFormat | null => {
  const name = basename(filePath);

  if (name.endsWith(".nsprc")) {
    return "nsprc";
  }

  if (
    name === "audit-ci.json" ||
    name === "audit-ci.jsonc" ||
    name === ".audit-ci.json" ||
    name === ".audit-ci.jsonc"
  ) {
    return "audit-ci";
  }

  return null;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const unknown = (reason: string): Unknown => ({ unknown: reason });

const asserted = (value: string) => ({
  origin: "asserted" as const,
  value,
});

const firstLine = (message: string): string =>
  (message.split(/\r?\n/, 1)[0] ?? "unknown parse error").trim().slice(0, 180);

type ParsedSpec = {
  advisoryIds: string[];
  packageName: string | Unknown;
  packageRange: string | Unknown;
  paths: string[] | Unknown;
};

const parseModuleSpec = (spec: string): ParsedSpec => {
  const at = spec.lastIndexOf("@");
  const hasRange = at > 0;
  const name = hasRange ? spec.slice(0, at) : spec;
  const range = hasRange ? spec.slice(at + 1) : "";

  return {
    advisoryIds: [],
    packageName: name,
    packageRange:
      hasRange && range.length > 0
        ? range
        : unknown(
            hasRange
              ? "the module allowlist states an empty version range"
              : "the module allowlist states no version range",
          ),
    paths: unknown("the module allowlist states no dependency path"),
  };
};

const parsePathSpec = (spec: string): ParsedSpec | null => {
  const separator = spec.indexOf("|");
  const advisory = spec.slice(0, separator).trim();
  const path = spec.slice(separator + 1).trim();

  if (path.length === 0) {
    return null;
  }

  const segments = path.split(">").map((segment) => segment.trim());
  const last = segments[segments.length - 1];

  if (last === undefined || last.length === 0) {
    return null;
  }

  return {
    advisoryIds: advisory.length > 0 ? [advisory] : [],
    /**
     * A wildcard segment stays literal. This visualizer does not expand
     * package-name wildcards, so the record can only fail to match a concrete
     * package and remains visible as unmatched rather than broadening.
     */
    packageName: last,
    packageRange: unknown("the path allowlist states no version range"),
    paths: [path],
  };
};

const looksLikeAdvisory = (spec: string): boolean =>
  GHSA_ID.test(spec) ||
  CVE_ID.test(spec) ||
  /^\d+$/.test(spec) ||
  /^https?:\/\//i.test(spec);

const parseSpec = (
  specText: string,
  format: ExceptionAdapterFormat,
): ParsedSpec | null => {
  const spec = specText.trim();

  if (spec.length === 0) {
    return null;
  }

  if (spec.includes("|")) {
    return parsePathSpec(spec);
  }

  if (looksLikeAdvisory(spec)) {
    return {
      advisoryIds: [spec],
      packageName: unknown(
        "the allowlist entry names an advisory without a package",
      ),
      packageRange: unknown("the allowlist entry states no version range"),
      paths: unknown("the allowlist entry states no package path"),
    };
  }

  if (format === "nsprc" && (CWE_ID.test(spec) || spec.includes(">"))) {
    /**
     * A CWE or a dependency-tree expression is not an advisory identifier this
     * visualizer can match. Keeping it in advisoryIds preserves the entry in
     * the evidence; its normalized id token cannot match a finding advisory.
     */
    return {
      advisoryIds: [spec],
      packageName: unknown(
        "the source uses an identity form this visualizer does not match",
      ),
      packageRange: unknown("the source entry states no version range"),
      paths: unknown("the source entry states no package path"),
    };
  }

  return parseModuleSpec(spec);
};

const isExpiryNumber = (value: unknown): value is number | string => {
  if (typeof value === "number") {
    return true;
  }

  return typeof value === "string" && /^\d+$/.test(value.trim());
};

/**
 * Only unambiguous instants are accepted. An ISO datetime keeps its offset, and
 * an ISO date-only value is interpreted as 00:00:00Z under the producer
 * documentation. A numeric value is epoch seconds below 100 billion for .nsprc
 * and epoch milliseconds otherwise. Human-readable text without a zone remains
 * unknown with a reason instead of being guessed into an instant.
 */
export const parseExpiry = (
  value: unknown,
  format: ExceptionAdapterFormat,
): string | Unknown => {
  if (value === undefined || value === null) {
    return unknown("the source record states no expiry date");
  }

  if (isExpiryNumber(value)) {
    const numeric = typeof value === "number" ? value : Number(value.trim());

    if (!Number.isFinite(numeric) || numeric <= 0) {
      return unknown("the source expiry is not a valid instant");
    }

    const milliseconds =
      format === "nsprc" && numeric < 100_000_000_000
        ? numeric * 1000
        : numeric;
    const date = new Date(milliseconds);

    if (Number.isNaN(date.getTime())) {
      return unknown("the source expiry is not a valid instant");
    }

    return date.toISOString();
  }

  if (typeof value === "string") {
    const trimmed = value.trim();

    if (TimestampSchema.safeParse(trimmed).success) {
      return trimmed;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const date = new Date(`${trimmed}T00:00:00.000Z`);

      if (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === trimmed
      ) {
        return date.toISOString();
      }

      return unknown("the source expiry is not a valid date");
    }

    return unknown("the source expiry is not an unambiguous instant");
  }

  return unknown("the source expiry is not an unambiguous instant");
};

const buildRecord = (options: {
  id: string;
  spec: ParsedSpec;
  reason: string | null;
  active: boolean;
  expiry: string | Unknown;
  label: string;
}): ExceptionRecord => {
  const reason =
    options.reason !== null && options.reason.trim().length > 0
      ? asserted(options.reason)
      : unknown("the source record states no justification");

  return {
    id: options.id,
    advisoryIds: options.spec.advisoryIds,
    package: {
      name: options.spec.packageName,
      range: options.spec.packageRange,
      paths: options.spec.paths,
    },
    createdAt: unknown("the source record states no creation time"),
    expiresAt: options.expiry,
    owner: unknown("the source record states no owner or approver"),
    justification: reason,
    compensatingControls: unknown(
      "the source record states no compensating controls",
    ),
    executionContext: unknown("the source record states no execution context"),
    reachability: {
      state: "unknown",
      evidence: unknown("the source record states no reachability evidence"),
      origin: "derived",
    },
    reviewDate: unknown("the source record states no review date"),
    source: {
      artifact: options.label,
      createdAt: unknown("the source record states no source creation time"),
    },
    active: options.active,
  };
};

const shapeFailure = (paths: string[]): ExceptionAdapterResult => ({
  ok: false,
  failure: { kind: "not-an-exception-register", paths },
});

const finalizeArtifact = (
  format: ExceptionAdapterFormat,
  records: ExceptionRecord[],
): ExceptionAdapterResult => {
  const sourceName = format === "audit-ci" ? "allowlist file" : ".nsprc file";
  const artifact = {
    schemaVersion: EXCEPTION_SCHEMA_VERSION,
    kind: "exception-register",
    producer: {
      name:
        format === "audit-ci"
          ? "audit-ci allowlist"
          : "better-npm-audit .nsprc",
      version: unknown(`the ${sourceName} states no producer version`),
    },
    createdAt: unknown("the exception source states no creation time"),
    subject: {
      kind: "project",
      label: unknown("the exception source states no project label"),
    },
    data: {
      policy: {
        expiryDays: unknown("the exception source states no expiry policy"),
        reviewIntervalDays: unknown(
          "the exception source states no review policy",
        ),
      },
      records,
      history: unknown("the adapter reads only the current file"),
    },
  };

  const parsed = ExceptionArtifactSchema.safeParse(artifact);

  if (!parsed.success) {
    return shapeFailure(
      parsed.error.issues
        .slice(0, MAX_REPORTED_PATHS)
        .map((issue) => issue.path.map(String).join(".") || "(root)"),
    );
  }

  return { ok: true, artifact: parsed.data };
};

/**
 * audit-ci's allowlist accepts advisory, module, and dependency-path entries.
 * JSONC comments and trailing commas are read through a real parser. An entry
 * object is the NSPRecord form with active, expiry, and notes. A non-boolean
 * active or non-string notes is a shape failure, not a silent default.
 */
export const parseAuditCiArtifact = (
  text: string,
  label: string,
): ExceptionAdapterResult => {
  const errors: ParseError[] = [];
  const raw = parseJsonc(text, errors, {
    allowTrailingComma: true,
    disallowComments: false,
  });

  if (errors.length > 0) {
    const first = errors[0] as ParseError;

    return {
      ok: false,
      failure: {
        kind: "not-json",
        reason: `invalid JSONC at offset ${first.offset}: ${printParseErrorCode(first.error)}`,
      },
    };
  }

  if (!isPlainObject(raw)) {
    return shapeFailure(["(root)"]);
  }

  const allowlist = raw.allowlist;

  if (!Array.isArray(allowlist)) {
    return shapeFailure(["allowlist"]);
  }

  const records: ExceptionRecord[] = [];
  let ordinal = 0;

  for (const [entryIndex, entry] of allowlist.entries()) {
    if (typeof entry === "string") {
      const spec = parseSpec(entry, "audit-ci");

      if (spec === null) {
        return shapeFailure([`allowlist.${entryIndex}`]);
      }

      ordinal += 1;
      records.push(
        buildRecord({
          id: `audit-ci-${ordinal}`,
          spec,
          reason: null,
          active: true,
          expiry: unknown("the allowlist entry states no expiry date"),
          label,
        }),
      );
      continue;
    }

    if (!isPlainObject(entry)) {
      return shapeFailure([`allowlist.${entryIndex}`]);
    }

    for (const [specText, value] of Object.entries(entry)) {
      if (!isPlainObject(value)) {
        return shapeFailure([`allowlist.${entryIndex}`]);
      }

      const spec = parseSpec(specText, "audit-ci");

      if (spec === null) {
        return shapeFailure([`allowlist.${entryIndex}`]);
      }

      if (value.active !== undefined && typeof value.active !== "boolean") {
        return shapeFailure([`allowlist.${entryIndex}.active`]);
      }

      if (value.notes !== undefined && typeof value.notes !== "string") {
        return shapeFailure([`allowlist.${entryIndex}.notes`]);
      }

      ordinal += 1;
      records.push(
        buildRecord({
          id: `audit-ci-${ordinal}`,
          spec,
          reason: typeof value.notes === "string" ? value.notes : null,
          active: value.active === undefined ? true : value.active,
          expiry: parseExpiry(value.expiry, "audit-ci"),
          label,
        }),
      );
    }
  }

  return finalizeArtifact("audit-ci", records);
};

/**
 * .nsprc is YAML-compatible, and JSON is accepted as a YAML subset. A string
 * value is the reason; an object value is an NSPRecord with active, notes, and
 * expiry. CWE and dependency-tree keys are preserved as unmatched records.
 */
export const parseNsprcArtifact = (
  text: string,
  label: string,
): ExceptionAdapterResult => {
  let raw: unknown;

  try {
    raw = parseYaml(text, { uniqueKeys: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return {
      ok: false,
      failure: {
        kind: "not-json",
        reason: `could not be parsed as YAML: ${firstLine(message)}`,
      },
    };
  }

  if (!isPlainObject(raw)) {
    return shapeFailure(["(root)"]);
  }

  const records: ExceptionRecord[] = [];
  let ordinal = 0;

  for (const [entryIndex, [specText, value]] of Object.entries(raw).entries()) {
    const spec = parseSpec(specText, "nsprc");

    if (spec === null) {
      return shapeFailure([`entry.${entryIndex}`]);
    }

    let reason: string | null = null;
    let active = true;
    let expiry: string | Unknown = unknown(
      "the source record states no expiry date",
    );

    if (typeof value === "string") {
      reason = value;
    } else if (isPlainObject(value)) {
      if (value.active !== undefined && typeof value.active !== "boolean") {
        return shapeFailure([`entry.${entryIndex}.active`]);
      }

      if (value.notes !== undefined && typeof value.notes !== "string") {
        return shapeFailure([`entry.${entryIndex}.notes`]);
      }

      active = value.active === undefined ? true : value.active;
      reason = typeof value.notes === "string" ? value.notes : null;
      expiry = parseExpiry(value.expiry, "nsprc");
    } else {
      return shapeFailure([`entry.${entryIndex}`]);
    }

    ordinal += 1;
    records.push(
      buildRecord({
        id: `nsprc-${ordinal}`,
        spec,
        reason,
        active,
        expiry,
        label,
      }),
    );
  }

  return finalizeArtifact("nsprc", records);
};

export const parseAdapterArtifact = (
  format: ExceptionAdapterFormat,
  text: string,
  label: string,
): ExceptionAdapterResult =>
  format === "audit-ci"
    ? parseAuditCiArtifact(text, label)
    : parseNsprcArtifact(text, label);
