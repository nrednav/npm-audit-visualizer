import { OUTCOME_LABELS } from "@npm-audit-visualizer/contract";
import { describe, expect, it } from "vitest";
import {
  evaluateOutcomes,
  isCompleteVerification,
} from "../../src/report/outcomes.js";
import {
  absentAttribution,
  artifactOf,
  comparisonEntry,
  comparisonOf,
  completeChecks,
  exceptionAvailableOf,
  suppliedAttribution,
  unknown,
} from "../verification-fixtures.js";

const current = [
  { key: "persistent", name: "persistent" },
  { key: "gone", name: "gone" },
  { key: "fresh", name: "fresh" },
];

const comparison = comparisonOf([
  comparisonEntry({ key: "persistent", classification: "persistent" }),
  comparisonEntry({ key: "gone", classification: "no-longer-reported" }),
  comparisonEntry({ key: "fresh", classification: "new" }),
]);

const availableVerification = (checks = completeChecks()) => ({
  status: "available" as const,
  artifact: artifactOf({ checks }),
});

describe("honest outcome labels", () => {
  it("produces no outcome when no verification or comparison evidence exists", () => {
    expect(
      evaluateOutcomes({
        current,
        comparison: null,
        verification: null,
        exceptions: exceptionAvailableOf({ persistent: [0] }, ["active"]),
      }),
    ).toEqual([]);
  });

  it("classifies persistent and missing findings from comparison alone", () => {
    const outcomes = evaluateOutcomes({
      current,
      comparison,
      verification: null,
      exceptions: null,
    });

    expect(
      Object.fromEntries(outcomes.map((entry) => [entry.key, entry.outcome])),
    ).toEqual({
      persistent: "STILL_REPORTED",
      gone: "NO_LONGER_REPORTED",
    });
    expect(outcomes.every((entry) => entry.basis.length > 0)).toBe(true);
    expect(outcomes.find((entry) => entry.key === "fresh")).toBeUndefined();
  });

  it("keeps EXCEPTION_DOCUMENTED distinct from NO_LONGER_REPORTED", () => {
    const outcomes = evaluateOutcomes({
      current: current.filter((finding) => finding.key !== "gone"),
      comparison,
      verification: null,
      exceptions: exceptionAvailableOf({ persistent: [0], gone: [1] }, [
        "active",
        "active",
      ]),
    });

    expect(
      Object.fromEntries(outcomes.map((entry) => [entry.key, entry.outcome])),
    ).toEqual({
      persistent: "EXCEPTION_DOCUMENTED",
      gone: "NO_LONGER_REPORTED",
    });
  });

  it("does not treat an expired or disabled exception as documented acceptance", () => {
    for (const state of ["expired", "disabled", "review-due"] as const) {
      const outcomes = evaluateOutcomes({
        current,
        comparison,
        verification: null,
        exceptions: exceptionAvailableOf({ persistent: [0] }, [state]),
      });
      const persistent = outcomes.find((entry) => entry.key === "persistent");

      expect(persistent?.outcome).toBe(
        state === "review-due" ? "EXCEPTION_DOCUMENTED" : "STILL_REPORTED",
      );
    }
  });

  it("never turns a passing test suite into a safe or fixed claim", () => {
    const outcomes = evaluateOutcomes({
      current,
      comparison: comparisonOf([
        comparisonEntry({ key: "persistent", classification: "persistent" }),
      ]),
      verification: availableVerification(
        completeChecks({
          tests: { ...completeChecks().tests!, state: "pass" },
        }),
      ),
      exceptions: null,
    });

    expect(outcomes[0]?.outcome).toBe("STILL_REPORTED");
    expect(OUTCOME_LABELS).not.toContain("SAFE");
    expect(OUTCOME_LABELS).not.toContain("FIXED");
  });

  it("treats a partial artifact as incomplete for the findings in its scope", () => {
    const cases = [
      { resolvedTree: undefined },
      {
        tests: {
          state: "unknown" as const,
          evidence: unknown("no test run"),
          source: unknown("no test run"),
          observedAt: unknown("no test run"),
        },
      },
      {
        auditStatus: {
          ...completeChecks().auditStatus!,
          observedAt: unknown("no time"),
        },
      },
      {
        operatorAttribution: {
          ...suppliedAttribution,
          source: unknown("no author"),
        },
      },
    ];

    for (const override of cases) {
      const checks = { ...completeChecks(), ...override };
      const outcomes = evaluateOutcomes({
        current,
        comparison,
        verification: availableVerification(checks as never),
        exceptions: null,
      });

      expect(
        outcomes.find((entry) => entry.key === "persistent")?.outcome,
      ).toBe("VERIFICATION_INCOMPLETE");
      expect(outcomes.find((entry) => entry.key === "gone")?.outcome).toBe(
        "VERIFICATION_INCOMPLETE",
      );
      expect(outcomes.find((entry) => entry.key === "fresh")).toBeUndefined();
    }
  });

  it("treats operator attribution absent as a complete absence, and supplied with note, author, and time as complete", () => {
    expect(
      isCompleteVerification(
        availableVerification(
          completeChecks({ operatorAttribution: absentAttribution }),
        ),
      ),
    ).toBe(true);
    expect(
      isCompleteVerification(
        availableVerification(
          completeChecks({ operatorAttribution: suppliedAttribution }),
        ),
      ),
    ).toBe(true);
  });

  it("keeps comparison outcomes when verification is unavailable", () => {
    const outcomes = evaluateOutcomes({
      current,
      comparison,
      verification: {
        status: "unavailable",
        artifactLabel: "verification.json",
        failure: { kind: "missing", detail: "No file exists." },
      },
      exceptions: null,
    });

    expect(
      Object.fromEntries(outcomes.map((entry) => [entry.key, entry.outcome])),
    ).toEqual({
      persistent: "STILL_REPORTED",
      gone: "NO_LONGER_REPORTED",
    });
  });

  it("produces no outcome when verification is unavailable and there is no comparison", () => {
    expect(
      evaluateOutcomes({
        current,
        comparison: null,
        verification: {
          status: "unavailable",
          artifactLabel: "verification.json",
          failure: { kind: "missing", detail: "No file exists." },
        },
        exceptions: null,
      }),
    ).toEqual([]);
  });

  it("labels a rolled-back remediation without claiming a new finding was rolled back", () => {
    const rolledBack = availableVerification(
      completeChecks({
        resolvedTree: {
          ...completeChecks().resolvedTree!,
          state: "rolled-back",
        },
      }),
    );
    const outcomes = evaluateOutcomes({
      current: current.filter((finding) => finding.key !== "gone"),
      comparison,
      verification: rolledBack,
      exceptions: exceptionAvailableOf({ persistent: [0] }, ["active"]),
    });

    expect(
      Object.fromEntries(outcomes.map((entry) => [entry.key, entry.outcome])),
    ).toEqual({
      persistent: "ROLLED_BACK",
      gone: "NO_LONGER_REPORTED",
    });
  });

  it("uses the audit-status check only when no comparison exists", () => {
    const still = evaluateOutcomes({
      current,
      comparison: null,
      verification: availableVerification(
        completeChecks({
          auditStatus: {
            ...completeChecks().auditStatus!,
            state: "still-reported",
          },
        }),
      ),
      exceptions: null,
    });
    const noLonger = evaluateOutcomes({
      current,
      comparison: null,
      verification: availableVerification(completeChecks()),
      exceptions: null,
    });

    expect(still.map((entry) => entry.outcome)).toEqual([
      "STILL_REPORTED",
      "STILL_REPORTED",
      "STILL_REPORTED",
    ]);
    expect(noLonger).toEqual([]);
  });
});
