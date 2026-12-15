import type { ExceptionAlignment } from "@npm-audit-visualizer/contract";
import { describe, expect, it } from "vitest";
import {
  advisoryTokens,
  type ExceptionAlignmentFinding,
  evaluateExceptions,
} from "../../src/report/exception-align.js";
import { relateRanges } from "../../src/report/range-relation.js";
import { artifactOf, recordOf, unknown } from "../exception-fixtures.js";

const NOW = new Date("2026-02-01T00:00:00Z");

const finding = (
  overrides: Partial<ExceptionAlignmentFinding> = {},
): ExceptionAlignmentFinding => ({
  id: "minimist",
  name: "minimist",
  range: "<=0.2.3 || 1.0.0 - 1.2.5",
  advisories: [
    {
      url: "https://github.com/advisories/GHSA-vh95-rmgr-6w4m",
      source: 1095524,
    },
  ],
  ...overrides,
});

const alignmentOf = (
  findings: readonly ExceptionAlignmentFinding[],
  artifact = artifactOf(),
  now = NOW,
  budget?: number,
): ExceptionAlignment => {
  const result = evaluateExceptions(
    findings,
    artifact,
    relateRanges,
    now,
    budget,
  );

  if (!result.ok) {
    throw new Error(`unexpected ${result.failure.kind}`);
  }

  return result.alignment;
};

describe("advisory tokens", () => {
  it("normalizes GHSA and CVE identifiers wherever they sit", () => {
    expect(advisoryTokens("GHSA-vh95-rmgr-6w4m")).toContain(
      "ghsa:GHSA-VH95-RMGR-6W4M",
    );
    expect(advisoryTokens("https://example.test/CVE-2024-1234")).toContain(
      "cve:CVE-2024-1234",
    );
  });

  it("normalizes numeric sources and advisory URLs", () => {
    expect(advisoryTokens("1095524")).toEqual(["source:1095524"]);
    expect(advisoryTokens("https://github.com/advisories/1095524/")).toContain(
      "source:1095524",
    );
    expect(
      advisoryTokens("https://github.com/advisories/GHSA-vh95-rmgr-6w4m"),
    ).toContain("url:https://github.com/advisories/ghsa-vh95-rmgr-6w4m");
  });

  it("gives an unrelated string an id token that no finding carries", () => {
    expect(advisoryTokens("CWE-471")).toEqual(["id:cwe-471"]);
    expect(advisoryTokens("   ")).toEqual([]);
  });
});

describe("conservative matching", () => {
  it("matches on advisory identity and package name when range is unknown", () => {
    const alignment = alignmentOf([finding()]);

    expect(alignment.findings.minimist).toEqual([0]);
    expect(alignment.reviews[0]?.match).toEqual({
      state: "matched",
      findingId: "minimist",
    });
  });

  it("matches through full URL, numeric source, and URL-carried CVE aliases", () => {
    const byUrl = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            advisoryIds: ["https://github.com/advisories/GHSA-vh95-rmgr-6w4m"],
          }),
        ],
      }),
    );
    expect(byUrl.reviews[0]?.match.state).toBe("matched");

    const bySource = alignmentOf(
      [finding()],
      artifactOf({ records: [recordOf({ advisoryIds: ["1095524"] })] }),
    );
    expect(bySource.reviews[0]?.match.state).toBe("matched");

    const cveFinding = finding({
      id: "cve-finding",
      advisories: [{ url: "https://example.test/CVE-2024-1234", source: 42 }],
    });
    const byCve = alignmentOf(
      [cveFinding],
      artifactOf({ records: [recordOf({ advisoryIds: ["CVE-2024-1234"] })] }),
    );
    expect(byCve.reviews[0]?.match.state).toBe("matched");
  });

  it("does not match an unrelated CWE or a package the finding does not name", () => {
    const cwe = alignmentOf(
      [finding()],
      artifactOf({ records: [recordOf({ advisoryIds: ["CWE-471"] })] }),
    );
    expect(cwe.reviews[0]?.match).toEqual({ state: "unmatched" });
    expect(cwe.findings.minimist).toEqual([]);

    const otherPackage = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "other-package",
              range: unknown(),
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(otherPackage.reviews[0]?.match).toEqual({ state: "unmatched" });
  });

  it("accepts a covering range and rejects a disjoint range", () => {
    const covers = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: "<=9.0.0",
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(covers.reviews[0]?.match.state).toBe("matched");

    const disjoint = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: ">=2.0.0",
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(disjoint.reviews[0]?.match).toEqual({ state: "unmatched" });
    expect(disjoint.findings.minimist).toEqual([]);
  });

  it("marks a supplied overlap or unparseable range as ambiguous", () => {
    const overlap = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: "1.2.0 - 1.2.5",
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(overlap.reviews[0]?.match).toEqual({
      state: "ambiguous",
      candidateFindingIds: ["minimist"],
      reason: "range-overlap",
    });
    expect(overlap.reviews[0]?.state).toBe("ambiguous");
    expect(overlap.findings.minimist).toEqual([]);

    const unparseable = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: "not a range at all",
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(unparseable.reviews[0]?.match).toEqual({
      state: "ambiguous",
      candidateFindingIds: ["minimist"],
      reason: "range-unknown",
    });
  });

  it("keeps every candidate when more than one finding could be covered", () => {
    const first = finding({ id: "first" });
    const second = finding({ id: "second" });
    const alignment = alignmentOf(
      [first, second],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: "<=9.0.0",
              paths: unknown(),
            },
          }),
        ],
      }),
    );

    expect(alignment.reviews[0]?.match).toEqual({
      state: "ambiguous",
      candidateFindingIds: ["first", "second"],
      reason: "multiple-findings",
    });
    expect(alignment.findings).toEqual({ first: [], second: [] });
  });

  it("supports a package-wide record and leaves it ambiguous when the package is not unique", () => {
    const one = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            advisoryIds: [],
            package: {
              name: "minimist",
              range: unknown(),
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(one.reviews[0]?.match.state).toBe("matched");

    const two = alignmentOf(
      [finding({ id: "first" }), finding({ id: "second" })],
      artifactOf({
        records: [
          recordOf({
            advisoryIds: [],
            package: {
              name: "minimist",
              range: unknown(),
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(two.reviews[0]?.match).toEqual({
      state: "ambiguous",
      candidateFindingIds: ["first", "second"],
      reason: "multiple-findings",
    });
  });

  it("gives every finding an entry and every record one review in order", () => {
    const alignment = alignmentOf(
      [
        finding({ id: "one" }),
        finding({
          id: "two",
          name: "semver",
          advisories: [
            {
              url: "https://github.com/advisories/GHSA-c2qf-rxjj-qqgw",
              source: 1095365,
            },
          ],
        }),
      ],
      artifactOf({
        records: [
          recordOf({
            advisoryIds: ["GHSA-gxpj-cx7g-858c"],
          }),
          recordOf({
            id: "EX-002",
            advisoryIds: ["GHSA-vh95-rmgr-6w4m"],
          }),
        ],
      }),
    );

    expect(Object.keys(alignment.findings).sort()).toEqual(["one", "two"]);
    expect(alignment.findings.two).toEqual([]);
    expect(alignment.reviews.map((review) => review.index)).toEqual([0, 1]);
    expect(alignment.reviews[0]?.match.state).toBe("unmatched");
    expect(alignment.reviews[1]?.match.state).toBe("matched");
    expect(alignment.findings.one).toEqual([1]);

    const repeated = alignmentOf(
      [
        finding({ id: "one" }),
        finding({
          id: "two",
          name: "semver",
          advisories: [
            {
              url: "https://github.com/advisories/GHSA-c2qf-rxjj-qqgw",
              source: 1095365,
            },
          ],
        }),
      ],
      artifactOf({
        records: [
          recordOf({ advisoryIds: ["GHSA-gxpj-cx7g-858c"] }),
          recordOf({
            id: "EX-002",
            advisoryIds: ["GHSA-vh95-rmgr-6w4m"],
          }),
        ],
      }),
    );
    expect(repeated).toEqual(alignment);
  });
});

describe("range comparison budget", () => {
  const rangedFindings = ["1.0.0", "2.0.0", "3.0.0"].map((range, index) =>
    finding({ id: `range-${index}`, range }),
  );
  const rangedRecord = recordOf({
    package: {
      name: "minimist",
      range: "<=9.0.0",
      paths: unknown(),
    },
  });

  it("returns comparison-limit once the budget is exhausted", () => {
    const result = evaluateExceptions(
      rangedFindings,
      artifactOf({ records: [rangedRecord] }),
      relateRanges,
      NOW,
      2,
    );

    expect(result).toEqual({
      ok: false,
      failure: { kind: "comparison-limit", limit: 2 },
    });
  });

  it("memoizes a repeated range pair against the same budget", () => {
    const sameRange = ["1.0.0", "1.0.0"].map((range, index) =>
      finding({ id: `same-${index}`, range }),
    );
    let calls = 0;
    const counting: typeof relateRanges = (findingRange, recordRange) => {
      calls += 1;
      return relateRanges(findingRange, recordRange);
    };

    const result = evaluateExceptions(
      sameRange,
      artifactOf({ records: [rangedRecord] }),
      counting,
      NOW,
      1,
    );

    expect(result.ok).toBe(true);
    expect(calls).toBe(1);
  });
});

describe("review states", () => {
  const stateAt = (now: Date, artifact = artifactOf()): string | undefined =>
    alignmentOf([finding()], artifact, now).reviews[0]?.state;

  it("is active before both dates", () => {
    expect(stateAt(new Date("2026-02-01T00:00:00Z"))).toBe("active");
  });

  it("is expired at the exact expiry instant and active one millisecond before", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          expiresAt: "2026-04-01T00:00:00Z",
          reviewDate: "2026-05-01T00:00:00Z",
        }),
      ],
    });

    expect(stateAt(new Date("2026-04-01T00:00:00Z"), artifact)).toBe("expired");
    expect(stateAt(new Date("2026-03-31T23:59:59.999Z"), artifact)).toBe(
      "active",
    );
  });

  it("is review-due at the exact review instant and active one millisecond before", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          expiresAt: "2026-05-01T00:00:00Z",
          reviewDate: "2026-03-01T00:00:00Z",
        }),
      ],
    });

    expect(stateAt(new Date("2026-03-01T00:00:00Z"), artifact)).toBe(
      "review-due",
    );
    expect(stateAt(new Date("2026-02-28T23:59:59.999Z"), artifact)).toBe(
      "active",
    );
  });

  it("gives expiry precedence when both dates have passed", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          expiresAt: "2026-03-01T00:00:00Z",
          reviewDate: "2026-02-01T00:00:00Z",
        }),
      ],
    });

    expect(stateAt(new Date("2026-04-01T00:00:00Z"), artifact)).toBe("expired");
  });

  it("reports no expiry when no expiry and no policy are stated", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          expiresAt: unknown("the register states no expiry date"),
          reviewDate: unknown("the register states no review date"),
        }),
      ],
    });

    expect(stateAt(new Date("2030-01-01T00:00:00Z"), artifact)).toBe(
      "no-expiry",
    );
  });

  it("reports review-due without an expiry when a stated review date has passed", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          expiresAt: unknown("the register states no expiry date"),
          reviewDate: "2026-02-01T00:00:00Z",
        }),
      ],
    });

    expect(stateAt(new Date("2026-02-01T00:00:00Z"), artifact)).toBe(
      "review-due",
    );
    expect(stateAt(new Date("2026-01-31T23:59:59.999Z"), artifact)).toBe(
      "no-expiry",
    );
  });

  it("keeps a disabled record visible as disabled even after expiry", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          active: false,
          expiresAt: "2025-01-01T00:00:00Z",
        }),
      ],
    });

    const alignment = alignmentOf(
      [finding()],
      artifact,
      new Date("2026-04-01T00:00:00Z"),
    );
    expect(alignment.reviews[0]?.state).toBe("disabled");
    expect(alignment.reviews[0]?.match.state).toBe("matched");
  });

  it("keeps unmatched and ambiguous precedence over dates", () => {
    const unmatched = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            advisoryIds: ["GHSA-gxpj-cx7g-858c"],
            expiresAt: "2025-01-01T00:00:00Z",
          }),
        ],
      }),
      new Date("2026-04-01T00:00:00Z"),
    );
    expect(unmatched.reviews[0]?.state).toBe("unmatched");

    const ambiguous = alignmentOf(
      [finding({ id: "first" }), finding({ id: "second" })],
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: "<=9.0.0",
              paths: unknown(),
            },
            expiresAt: "2025-01-01T00:00:00Z",
          }),
        ],
      }),
      new Date("2026-04-01T00:00:00Z"),
    );
    expect(ambiguous.reviews[0]?.state).toBe("ambiguous");
  });
});

describe("producer policy dates", () => {
  const policy = { expiryDays: 30, reviewIntervalDays: 10 };

  it("derives expiry from the stated interval and creation time", () => {
    const artifact = artifactOf({
      policy,
      records: [
        recordOf({
          createdAt: "2026-01-01T00:00:00Z",
          expiresAt: unknown("the register states no expiry date"),
          reviewDate: unknown("the register states no review date"),
        }),
      ],
    });
    const alignment = alignmentOf(
      [finding()],
      artifact,
      new Date("2026-01-31T00:00:00Z"),
    );

    expect(alignment.reviews[0]?.expiry).toEqual({
      basis: "policy",
      value: "2026-01-31T00:00:00.000Z",
    });
    expect(alignment.reviews[0]?.state).toBe("expired");
  });

  it("derives review-due from the stated interval before expiry", () => {
    const artifact = artifactOf({
      policy,
      records: [
        recordOf({
          createdAt: "2026-01-01T00:00:00Z",
          expiresAt: unknown("the register states no expiry date"),
          reviewDate: unknown("the register states no review date"),
        }),
      ],
    });
    const alignment = alignmentOf(
      [finding()],
      artifact,
      new Date("2026-01-11T00:00:00Z"),
    );

    expect(alignment.reviews[0]?.reviewDate).toEqual({
      basis: "policy",
      value: "2026-01-11T00:00:00.000Z",
    });
    expect(alignment.reviews[0]?.state).toBe("review-due");
  });

  it("does not apply a policy when creation time is unknown", () => {
    const artifact = artifactOf({
      policy,
      records: [
        recordOf({
          createdAt: unknown("the register states no creation time"),
          expiresAt: unknown("the register states no expiry date"),
          reviewDate: unknown("the register states no review date"),
        }),
      ],
    });
    const alignment = alignmentOf(
      [finding()],
      artifact,
      new Date("2027-01-01T00:00:00Z"),
    );

    expect(alignment.reviews[0]?.expiry.basis).toBe("unknown");
    expect(alignment.reviews[0]?.state).toBe("no-expiry");
  });

  it("uses no default interval when the artifact states no policy", () => {
    const artifact = artifactOf({
      records: [
        recordOf({
          createdAt: "2020-01-01T00:00:00Z",
          expiresAt: unknown("the register states no expiry date"),
          reviewDate: unknown("the register states no review date"),
        }),
      ],
    });
    const alignment = alignmentOf(
      [finding()],
      artifact,
      new Date("2030-01-01T00:00:00Z"),
    );

    expect(alignment.reviews[0]?.state).toBe("no-expiry");
  });
});

describe("duplicates and renewals", () => {
  it("marks every record that shares an id or an advisory-plus-package identity", () => {
    const sameId = alignmentOf(
      [finding()],
      artifactOf({
        records: [recordOf(), recordOf()],
      }),
    );
    expect(sameId.reviews.map((review) => review.duplicate)).toEqual([
      true,
      true,
    ]);
    expect(sameId.reviews.map((review) => review.renewed)).toEqual([
      false,
      false,
    ]);

    const sameIdentity = alignmentOf(
      [finding()],
      artifactOf({
        records: [recordOf({ id: "EX-001" }), recordOf({ id: "EX-002" })],
      }),
    );
    expect(sameIdentity.reviews.map((review) => review.duplicate)).toEqual([
      true,
      true,
    ]);

    const sameIdOnly = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({
            id: "EX-SAME",
            advisoryIds: ["GHSA-vh95-rmgr-6w4m"],
          }),
          recordOf({
            id: "EX-SAME",
            advisoryIds: ["GHSA-gxpj-cx7g-858c"],
          }),
        ],
      }),
    );
    expect(sameIdOnly.reviews.map((review) => review.duplicate)).toEqual([
      true,
      true,
    ]);

    const differentPackages = alignmentOf(
      [finding()],
      artifactOf({
        records: [
          recordOf({ id: "EX-001" }),
          recordOf({
            id: "EX-002",
            package: {
              name: "other-package",
              range: unknown(),
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    expect(differentPackages.reviews.map((review) => review.duplicate)).toEqual(
      [false, false],
    );
  });

  it("claims renewal only from supplied history for the same exception id", () => {
    const previous = {
      exceptionId: "EX-001",
      recordedAt: "2025-10-01T00:00:00Z",
      expiresAt: "2026-01-01T00:00:00Z",
    };
    const history = [previous];
    const renewed = alignmentOf([finding()], artifactOf({ history }));
    expect(renewed.reviews[0]?.renewed).toBe(true);

    const otherId = alignmentOf(
      [finding()],
      artifactOf({
        history: [{ ...previous, exceptionId: "EX-999" }],
      }),
    );
    expect(otherId.reviews[0]?.renewed).toBe(false);

    const emptyHistory = alignmentOf([finding()], artifactOf({ history: [] }));
    expect(emptyHistory.reviews[0]?.renewed).toBe(false);

    const unknownHistory = alignmentOf([finding()], artifactOf());
    expect(unknownHistory.reviews[0]?.renewed).toBe(false);
  });
});
