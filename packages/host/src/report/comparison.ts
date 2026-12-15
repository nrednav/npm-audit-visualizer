import { basename } from "node:path";
import {
  type Advisory,
  type AuditReport,
  COMPARISON_LIMITS_BYTES,
  type ComparisonAvailable,
  type ComparisonClass,
  type ComparisonCounts,
  type ComparisonEntry,
  type ComparisonEvidence,
  type ComparisonSide,
  type ComparisonUnavailable,
  isSafeLabel,
  type Severity,
} from "@npm-audit-visualizer/contract";
import { advisoryTokens } from "./exception-align.js";
import { describeReadFailure, type ReadFailure, readReport } from "./read.js";

const SAFE_FALLBACK_LABEL = "previous report";

export const comparisonLabelOf = (filePath: string): string => {
  const candidate = basename(filePath);

  return isSafeLabel(candidate) ? candidate : SAFE_FALLBACK_LABEL;
};

const isAdvisory = (entry: unknown): entry is Advisory =>
  typeof entry === "object" && entry !== null;

const GHSA_PATTERN = /GHSA-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}/i;
const CVE_PATTERN = /CVE-\d{4}-\d+/i;

type FindingIdentity = {
  key: string;
  name: string;
  severity: Severity;
  range: string;
  labels: string[];
  tokens: string[];
};

/**
 * Readable advisory labels and normalized tokens for one finding. Titles and
 * CWEs are not identity; the URL and numeric source are the same inputs the
 * exception matcher uses.
 */
const identityOf = (
  key: string,
  vulnerability: AuditReport["vulnerabilities"][string],
): FindingIdentity => {
  const advisories = vulnerability.via.filter(isAdvisory);
  const labels = new Set<string>();
  const tokens = new Set<string>();

  for (const advisory of advisories) {
    const url = advisory.url;
    const ghsa = GHSA_PATTERN.exec(url);
    const cve = CVE_PATTERN.exec(url);

    if (ghsa !== null) {
      labels.add(ghsa[0].toUpperCase());
    } else if (cve !== null) {
      labels.add(cve[0].toUpperCase());
    } else if (typeof advisory.source === "number") {
      labels.add(`npm advisory ${advisory.source}`);
    } else {
      labels.add(url.slice(0, 400));
    }

    for (const token of advisoryTokens(url)) {
      tokens.add(token);
    }

    if (typeof advisory.source === "number") {
      tokens.add(`source:${advisory.source}`);
    }
  }

  return {
    key,
    name: vulnerability.name,
    severity: vulnerability.severity,
    range: vulnerability.range,
    labels: [...labels].sort(),
    tokens: [...tokens].sort(),
  };
};

const identitiesOf = (report: AuditReport): Map<string, FindingIdentity> => {
  const identities = new Map<string, FindingIdentity>();

  for (const [key, vulnerability] of Object.entries(report.vulnerabilities)) {
    identities.set(key, identityOf(key, vulnerability));
  }

  return identities;
};

const sideOf = (identity: FindingIdentity): ComparisonSide => ({
  severity: identity.severity,
  range: identity.range,
  advisories: identity.labels,
});

const overlapKeys = (
  identity: FindingIdentity,
  others: Map<string, FindingIdentity>,
): string[] => {
  const keys: string[] = [];

  for (const [key, other] of others) {
    if (
      key !== identity.key &&
      other.tokens.some((token) => identity.tokens.includes(token))
    ) {
      keys.push(key);
    }
  }

  return keys.sort();
};

const sameMembers = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((member, index) => member === right[index]);

const entryOf = (
  key: string,
  previous: FindingIdentity | undefined,
  current: FindingIdentity | undefined,
  previousById: Map<string, FindingIdentity>,
  currentById: Map<string, FindingIdentity>,
): ComparisonEntry => {
  const classification: ComparisonClass =
    previous === undefined
      ? "new"
      : current === undefined
        ? "no-longer-reported"
        : "persistent";

  const flags: ComparisonEntry["flags"] = [];
  const related = new Set<string>();

  if (previous !== undefined && current !== undefined) {
    if (previous.range !== current.range) {
      flags.push("range-changed");
    }

    if (!sameMembers(previous.tokens, current.tokens)) {
      flags.push("advisory-identity-changed");
    }
  }

  const identity = current ?? previous!;

  for (const relatedKey of overlapKeys(identity, previousById)) {
    related.add(relatedKey);
  }

  for (const relatedKey of overlapKeys(identity, currentById)) {
    related.add(relatedKey);
  }

  if (related.size > 0) {
    flags.push("advisory-identity-appears-elsewhere");
  }

  return {
    key,
    name: identity.name,
    classification,
    previous: previous === undefined ? null : sideOf(previous),
    current: current === undefined ? null : sideOf(current),
    flags,
    relatedKeys: [...related].sort(),
  };
};

/**
 * Compare two validated reports by the report's own finding key. Advisory
 * identity is recorded beside the key so a renamed package or a repeated
 * advisory stays visible rather than being silently merged. The limits are
 * returned with the data because neither report states both audits' severity
 * threshold and dependency scope.
 */
export const compareReports = (
  current: AuditReport,
  previous: AuditReport,
  previousLabel: string,
  previousDigest: string,
): ComparisonAvailable => {
  const currentById = identitiesOf(current);
  const previousById = identitiesOf(previous);
  const keys = new Set([...currentById.keys(), ...previousById.keys()]);

  const entries = [...keys]
    .sort((left, right) => left.localeCompare(right))
    .map((key) =>
      entryOf(
        key,
        previousById.get(key),
        currentById.get(key),
        previousById,
        currentById,
      ),
    );

  const counts: ComparisonCounts = {
    new: entries.filter((entry) => entry.classification === "new").length,
    persistent: entries.filter((entry) => entry.classification === "persistent")
      .length,
    noLongerReported: entries.filter(
      (entry) => entry.classification === "no-longer-reported",
    ).length,
  };

  return {
    status: "available",
    previousLabel,
    previousDigest,
    entries,
    counts,
    limitations: [
      "The audit reports do not state that both audits used the same severity threshold and dependency scope. A missing finding can reflect a changed threshold or scope, not remediation.",
      "Findings are matched by the report key and normalized advisory identifiers. A renamed package can appear as a new finding and a no-longer-reported finding.",
      "No finding in this comparison is called fixed. No longer reported is an absence from the later report only.",
    ],
  };
};

const MAX_DETAIL_LENGTH = 400;

const boundedDetail = (detail: string): string =>
  detail.length <= MAX_DETAIL_LENGTH
    ? detail
    : `${detail.slice(0, MAX_DETAIL_LENGTH - 3)}...`;

const detailOfReadFailure = (failure: ReadFailure, label: string): string => {
  switch (failure.kind) {
    case "missing":
    case "unreadable":
    case "not-json":
      return boundedDetail(describeReadFailure({ ...failure, source: label }));
    case "not-a-report":
      return boundedDetail(describeReadFailure({ ...failure, source: label }));
    case "unsupported-version":
      return boundedDetail(describeReadFailure({ ...failure, source: label }));
  }
};

const unavailable = (
  label: string,
  failure: ComparisonUnavailable["failure"],
): ComparisonUnavailable => ({
  status: "unavailable",
  artifactLabel: label,
  failure,
});

export type ComparisonOutcome = {
  evidence: ComparisonEvidence | null;
  previousDigest: string | null;
  warning: string | null;
};

/**
 * Read the optional previous report and compare it with the current report.
 * Failure never blocks the audit: the result is unavailable, and the caller
 * receives no previous digest so a comparison-scoped verification artifact
 * cannot attach silently.
 */
export const acquireComparison = async (
  filePath: string | null,
  current: AuditReport,
): Promise<ComparisonOutcome> => {
  if (filePath === null) {
    return { evidence: null, previousDigest: null, warning: null };
  }

  const label = comparisonLabelOf(filePath);
  const read = await readReport(filePath, {
    maxBytes: COMPARISON_LIMITS_BYTES,
  });

  if (!read.ok) {
    const failure = read.failure;
    const detail = detailOfReadFailure(failure, label);

    return {
      evidence: unavailable(label, { kind: failure.kind, detail }),
      previousDigest: null,
      warning: `Comparison evidence is unavailable. ${detail}`,
    };
  }

  return {
    evidence: compareReports(current, read.report, label, read.digest),
    previousDigest: read.digest,
    warning: null,
  };
};
