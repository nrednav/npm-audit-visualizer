import type {
  EffectiveDate,
  ExceptionAlignment,
  ExceptionArtifact,
  ExceptionMatch,
  ExceptionRecord,
  ExceptionReview,
  ExceptionReviewState,
  Unknown,
} from "@npm-audit-visualizer/contract";
import type { RangeRelationFn } from "./range-relation.js";

export const EXCEPTION_COMPARISON_BUDGET = 20_000;

const DAY_MS = 86_400_000;

const GHSA_PATTERN = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/gi;
const CVE_PATTERN = /CVE-\d{4}-\d{4,}/gi;
const ADVISORY_PATH_PATTERN = /\/advisories\/(\d+)(?:\/|$)/i;

/**
 * What the matcher needs from one finding. Advisories contribute only their
 * URL and numeric source: a title or a CWE is not an advisory identity.
 */
export type ExceptionAlignmentFinding = {
  id: string;
  name: string;
  range: string;
  advisories: readonly { url: string; source?: number }[];
};

export type ExceptionAlignFailure = {
  kind: "comparison-limit";
  limit: number;
};

export type ExceptionAlignResult =
  | { ok: true; alignment: ExceptionAlignment }
  | { ok: false; failure: ExceptionAlignFailure };

/**
 * Normalizes an advisory identifier into tokens that can be compared across
 * spellings. GHSA and CVE identifiers match by identifier wherever they sit;
 * a numeric source or advisory URL matches by source; an exact URL matches by
 * URL; anything else gets an id token that no finding advisory carries, so a
 * CWE or an unrelated string cannot become a certain match.
 */
export const advisoryTokens = (value: string): string[] => {
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    return [];
  }

  const tokens = new Set<string>();

  for (const match of trimmed.matchAll(GHSA_PATTERN)) {
    tokens.add(`ghsa:${match[0].toUpperCase()}`);
  }

  for (const match of trimmed.matchAll(CVE_PATTERN)) {
    tokens.add(`cve:${match[0].toUpperCase()}`);
  }

  const byPath = ADVISORY_PATH_PATTERN.exec(trimmed);

  if (byPath !== null) {
    tokens.add(`source:${byPath[1]}`);
  }

  if (/^\d+$/.test(trimmed)) {
    tokens.add(`source:${trimmed}`);
  }

  if (/^https?:\/\//i.test(trimmed)) {
    tokens.add(
      `url:${trimmed.replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase()}`,
    );
  }

  if (tokens.size === 0) {
    tokens.add(`id:${trimmed.toLowerCase()}`);
  }

  return [...tokens];
};

const tokensOfFinding = (finding: ExceptionAlignmentFinding): Set<string> => {
  const tokens = new Set<string>();

  for (const advisory of finding.advisories) {
    for (const token of advisoryTokens(advisory.url)) {
      tokens.add(token);
    }

    if (typeof advisory.source === "number") {
      tokens.add(`source:${advisory.source}`);
    }
  }

  return tokens;
};

const tokensOfRecord = (record: ExceptionRecord): Set<string> => {
  const tokens = new Set<string>();

  for (const identifier of record.advisoryIds) {
    for (const token of advisoryTokens(identifier)) {
      tokens.add(token);
    }
  }

  return tokens;
};

const duplicateIdentity = (record: ExceptionRecord): string => {
  const tokens = [...tokensOfRecord(record)].sort().join(",");
  const name =
    typeof record.package.name === "string" ? record.package.name : "?";

  return `${tokens}|${name}`;
};

const isUnknown = (value: unknown): value is Unknown =>
  typeof value === "object" &&
  value !== null &&
  "unknown" in value &&
  typeof (value as { unknown: unknown }).unknown === "string";

const effectiveDate = (
  recordValue: string | Unknown,
  createdAt: string | Unknown,
  policyDays: number | Unknown,
  what: "expiry" | "review",
): EffectiveDate => {
  if (typeof recordValue === "string") {
    return { basis: "record", value: recordValue };
  }

  if (typeof createdAt === "string" && typeof policyDays === "number") {
    return {
      basis: "policy",
      value: new Date(
        Date.parse(createdAt) + policyDays * DAY_MS,
      ).toISOString(),
    };
  }

  if (typeof createdAt !== "string" && typeof policyDays === "number") {
    return {
      basis: "unknown",
      value: {
        unknown: `no ${what} date was supplied and the policy needs a stated creation time`,
      },
    };
  }

  if (isUnknown(recordValue)) {
    return { basis: "unknown", value: recordValue };
  }

  return {
    basis: "unknown",
    value: { unknown: `no ${what} date was supplied` },
  };
};

const stateOf = (
  match: ExceptionMatch,
  record: ExceptionRecord,
  expiry: EffectiveDate,
  reviewDate: EffectiveDate,
  now: Date,
): ExceptionReviewState => {
  if (match.state === "unmatched") {
    return "unmatched";
  }

  if (match.state === "ambiguous") {
    return "ambiguous";
  }

  if (!record.active) {
    return "disabled";
  }

  if (expiry.basis !== "unknown" && now.getTime() >= Date.parse(expiry.value)) {
    return "expired";
  }

  if (
    reviewDate.basis !== "unknown" &&
    now.getTime() >= Date.parse(reviewDate.value)
  ) {
    return "review-due";
  }

  if (expiry.basis === "unknown") {
    return "no-expiry";
  }

  return "active";
};

/**
 * Aligns every exception record to the report's findings and evaluates each
 * record's review state at the injected instant.
 *
 * The matcher is conservative in one direction: a record is certain only when
 * exactly one finding satisfies advisory identity, package name, and any
 * supplied range, and no other candidate could also be covered. An unsupplied
 * range does not constrain the match, because advisory identity plus package
 * name is the scope the record states. A supplied range that is disjoint
 * removes the candidate; overlap or unknown range makes the record ambiguous.
 *
 * Every record has at most one match result. Unmatched and ambiguous records
 * stay in the evidence and are never attached to a finding. Range comparisons
 * are memoized within one call and bounded; exceeding the bound returns no
 * alignment rather than a partial one.
 */
export const evaluateExceptions = (
  findings: readonly ExceptionAlignmentFinding[],
  artifact: ExceptionArtifact,
  relate: RangeRelationFn,
  now: Date,
  budget: number = EXCEPTION_COMPARISON_BUDGET,
): ExceptionAlignResult => {
  const byToken = new Map<string, number[]>();
  const byName = new Map<string, number[]>();

  findings.forEach((finding, index) => {
    const named = byName.get(finding.name);

    if (named === undefined) {
      byName.set(finding.name, [index]);
    } else {
      named.push(index);
    }

    for (const token of tokensOfFinding(finding)) {
      const existing = byToken.get(token);

      if (existing === undefined) {
        byToken.set(token, [index]);
      } else if (existing[existing.length - 1] !== index) {
        existing.push(index);
      }
    }
  });

  const comparisons = new Map<string, string>();
  let calls = 0;
  let limitFailure: ExceptionAlignFailure | null = null;

  const matchOf = (record: ExceptionRecord): ExceptionMatch | null => {
    const tokens = [...tokensOfRecord(record)];
    const packageName =
      typeof record.package.name === "string" ? record.package.name : null;
    const recordRange =
      typeof record.package.range === "string" ? record.package.range : null;

    let candidates: number[];

    if (tokens.length > 0) {
      const union = new Set<number>();

      for (const token of tokens) {
        for (const index of byToken.get(token) ?? []) {
          union.add(index);
        }
      }

      candidates = [...union];
    } else if (packageName !== null) {
      candidates = [...(byName.get(packageName) ?? [])];
    } else {
      candidates = [];
    }

    if (packageName !== null) {
      candidates = candidates.filter(
        (index) => findings[index]?.name === packageName,
      );
    }

    candidates.sort((left, right) => left - right);

    const certain: number[] = [];
    const ambiguousOverlap: number[] = [];
    const ambiguousUnknown: number[] = [];

    for (const index of candidates) {
      const finding = findings[index];

      if (finding === undefined) {
        continue;
      }

      if (recordRange === null) {
        certain.push(index);
        continue;
      }

      const key = `${finding.range}\u0000${recordRange}`;
      let relation = comparisons.get(key);

      if (relation === undefined) {
        if (calls >= budget) {
          limitFailure = { kind: "comparison-limit", limit: budget };
          return null;
        }

        calls += 1;
        relation = relate(finding.range, recordRange);
        comparisons.set(key, relation);
      }

      if (relation === "covers") {
        certain.push(index);
      } else if (relation === "overlap") {
        ambiguousOverlap.push(index);
      } else if (relation === "unknown") {
        ambiguousUnknown.push(index);
      }
    }

    const ambiguous = [...ambiguousOverlap, ...ambiguousUnknown];

    if (certain.length === 1 && ambiguous.length === 0) {
      return {
        state: "matched",
        findingId: findings[certain[0] as number]?.id ?? "",
      };
    }

    if (certain.length > 0 || ambiguous.length > 0) {
      const candidateIndexes = [...new Set([...certain, ...ambiguous])].sort(
        (left, right) => left - right,
      );
      const reason =
        certain.length > 1 || (certain.length === 1 && ambiguous.length > 0)
          ? "multiple-findings"
          : ambiguousOverlap.length > 0
            ? "range-overlap"
            : "range-unknown";

      return {
        state: "ambiguous",
        candidateFindingIds: candidateIndexes
          .map((index) => findings[index]?.id)
          .filter((id): id is string => id !== undefined),
        reason,
      };
    }

    return { state: "unmatched" };
  };

  const idCounts = new Map<string, number>();
  const identityCounts = new Map<string, number>();
  const historyCounts = new Map<string, number>();

  for (const record of artifact.data.records) {
    idCounts.set(record.id, (idCounts.get(record.id) ?? 0) + 1);
    const identity = duplicateIdentity(record);
    identityCounts.set(identity, (identityCounts.get(identity) ?? 0) + 1);
  }

  if (Array.isArray(artifact.data.history)) {
    for (const entry of artifact.data.history) {
      historyCounts.set(
        entry.exceptionId,
        (historyCounts.get(entry.exceptionId) ?? 0) + 1,
      );
    }
  }

  const reviews: ExceptionReview[] = [];
  const matchesByFinding: Record<string, number[]> = {};

  for (const finding of findings) {
    matchesByFinding[finding.id] = [];
  }

  for (const [index, record] of artifact.data.records.entries()) {
    const matched = matchOf(record);

    if (limitFailure !== null) {
      return { ok: false, failure: limitFailure };
    }

    const match: ExceptionMatch = matched ?? { state: "unmatched" };
    const expiry = effectiveDate(
      record.expiresAt,
      record.createdAt,
      artifact.data.policy.expiryDays,
      "expiry",
    );
    const reviewDate = effectiveDate(
      record.reviewDate,
      record.createdAt,
      artifact.data.policy.reviewIntervalDays,
      "review",
    );

    reviews.push({
      index,
      match,
      state: stateOf(match, record, expiry, reviewDate, now),
      duplicate:
        (idCounts.get(record.id) ?? 0) > 1 ||
        (identityCounts.get(duplicateIdentity(record)) ?? 0) > 1,
      renewed: (historyCounts.get(record.id) ?? 0) > 0,
      expiry,
      reviewDate,
    });

    if (match.state === "matched") {
      const existing = matchesByFinding[match.findingId];

      if (existing !== undefined) {
        existing.push(index);
      }
    }
  }

  return {
    ok: true,
    alignment: {
      findings: matchesByFinding,
      reviews,
    },
  };
};
