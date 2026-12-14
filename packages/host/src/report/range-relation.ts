import semver from "semver";

/**
 * How two version ranges relate. Covers means every version this finding range
 * can denote is also named by the record range, which is the only relation that
 * makes a record certain for that finding. Overlap means the ranges share
 * versions without one containing the other, so the record might or might not
 * be about the version this finding describes. Unknown means the comparison
 * could not be established at all.
 */
export type RangeRelation = "covers" | "overlap" | "disjoint" | "unknown";

export type RangeRelationFn = (
  findingRange: string,
  recordRange: string,
) => RangeRelation;

const OPTIONS = { includePrerelease: true } as const;

/**
 * The npm range arithmetic is kept behind this function so the alignment rule
 * depends on a relation and not on a parser. A parser exception becomes
 * unknown: an expression this tool cannot read is a reason for doubt, never a
 * reason to match or to exclude.
 *
 * An empty range is refused before parsing, because semver reads the empty
 * string as "any version" and would let a statement with no version bound
 * cover every finding for that package.
 */
export const relateRanges: RangeRelationFn = (findingRange, recordRange) => {
  if (findingRange.trim() === "" || recordRange.trim() === "") {
    return "unknown";
  }

  try {
    if (semver.subset(findingRange, recordRange, OPTIONS)) {
      return "covers";
    }

    return semver.intersects(findingRange, recordRange, OPTIONS)
      ? "overlap"
      : "disjoint";
  } catch {
    return "unknown";
  }
};
