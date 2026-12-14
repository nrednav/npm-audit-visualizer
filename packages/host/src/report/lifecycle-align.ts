import type {
  FindingAlignment,
  Lifecycle,
  LifecycleAlignment,
} from "@npm-audit-visualizer/contract";
import type { RangeRelationFn } from "./range-relation.js";

export const COMPARISON_BUDGET = 20_000;

export type AlignmentFinding = {
  id: string;
  name: string;
  range: string;
};

export type AlignFailure = {
  kind: "comparison-limit";
  limit: number;
};

export type AlignResult =
  | { ok: true; alignment: LifecycleAlignment }
  | { ok: false; failure: AlignFailure };

/**
 * Places each finding against the records that name its package.
 *
 * Every decision here is about avoiding a claim the evidence cannot support. A
 * record is certain only when its range is proven to contain the finding's
 * range. Two certain candidates are ambiguous rather than resolved by order,
 * because order is not evidence. A package nobody examined and a package whose
 * publisher said nothing are both unknown, with the reason kept apart. The
 * comparison count is bounded so a large artifact cannot stall the process
 * that reads it; hitting the bound yields no alignment at all rather than a
 * partial one.
 */
export const alignLifecycle = (
  findings: readonly AlignmentFinding[],
  artifact: Lifecycle,
  relate: RangeRelationFn,
  budget: number = COMPARISON_BUDGET,
): AlignResult => {
  const byName = new Map<string, number[]>();

  artifact.records.forEach((record, index) => {
    const existing = byName.get(record.name);
    if (existing === undefined) {
      byName.set(record.name, [index]);
    } else {
      existing.push(index);
    }
  });

  const examined = new Set(artifact.packagesExamined);
  const matched = new Set<number>();
  const comparisons = new Map<string, string>();
  const alignment: Record<string, FindingAlignment> = {};
  let calls = 0;

  for (const finding of findings) {
    const candidates = byName.get(finding.name) ?? [];

    if (candidates.length === 0) {
      alignment[finding.id] = {
        state: "none",
        reason: examined.has(finding.name) ? "no-record" : "not-examined",
      };
      continue;
    }

    const certain: number[] = [];
    const ambiguousOverlap: number[] = [];
    const ambiguousUnknown: number[] = [];

    for (const index of candidates) {
      const record = artifact.records[index];
      const recordRange = record?.range;

      if (record === undefined || recordRange === undefined) {
        continue;
      }

      if (typeof recordRange !== "string") {
        ambiguousUnknown.push(index);
        continue;
      }

      const key = `${finding.range}\u0000${recordRange}`;
      let relation = comparisons.get(key);

      if (relation === undefined) {
        if (calls >= budget) {
          return {
            ok: false,
            failure: { kind: "comparison-limit", limit: budget },
          };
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

    if (certain.length === 1) {
      const index = certain[0] as number;
      matched.add(index);
      alignment[finding.id] = { state: "certain", record: index };
      continue;
    }

    if (certain.length > 1) {
      for (const index of certain) {
        matched.add(index);
      }
      alignment[finding.id] = {
        state: "ambiguous",
        candidates: certain,
        reason: "multiple-certain",
      };
      continue;
    }

    const ambiguous = [...ambiguousOverlap, ...ambiguousUnknown];

    if (ambiguous.length > 0) {
      for (const index of ambiguous) {
        matched.add(index);
      }
      alignment[finding.id] = {
        state: "ambiguous",
        candidates: ambiguous,
        reason: ambiguousOverlap.length > 0 ? "range-overlap" : "range-unknown",
      };
      continue;
    }

    alignment[finding.id] = {
      state: "none",
      reason: examined.has(finding.name) ? "no-record" : "not-examined",
    };
  }

  const unmatchedRecords = artifact.records
    .map((_, index) => index)
    .filter((index) => !matched.has(index));

  return {
    ok: true,
    alignment: { findings: alignment, unmatchedRecords },
  };
};
