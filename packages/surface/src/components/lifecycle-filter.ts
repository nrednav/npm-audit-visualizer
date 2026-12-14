import type { Finding } from "@npm-audit-visualizer/contract";
import { reportsChange } from "@npm-audit-visualizer/contract";
import type { LifecycleState } from "src/components/visualizer/vulnerability-table/lifecycle-summary";

export type LifecycleChoice =
  | "deprecated-with-fix"
  | "deprecated"
  | "not-deprecated"
  | "unknown";

type ChoiceDefinition = {
  label: string;
  matches: (state: LifecycleState, reportedChange: boolean) => boolean;
};

/**
 * Four ways to read the lifecycle axis. "Deprecated with fix" is the attention
 * selection the triage flow names: deprecation and a reported remediation in
 * one finding. The other three isolate one lifecycle state each. Selection
 * filters rows only; it never rewrites severity totals or remediation state.
 */
const CHOICES: Record<LifecycleChoice, ChoiceDefinition> = {
  "deprecated-with-fix": {
    label: "Deprecated with fix",
    matches: (state, reportedChange) =>
      state === "deprecated" && reportedChange,
  },
  deprecated: {
    label: "Deprecated",
    matches: (state) => state === "deprecated",
  },
  "not-deprecated": {
    label: "Not deprecated",
    matches: (state) => state === "not-deprecated",
  },
  unknown: { label: "Unknown", matches: (state) => state === "unknown" },
};

export const LIFECYCLE_CHOICES = Object.keys(CHOICES) as LifecycleChoice[];

export const LIFECYCLE_OPTIONS: readonly {
  id: LifecycleChoice;
  label: string;
}[] = LIFECYCLE_CHOICES.map((id) => ({ id, label: CHOICES[id].label }));

export const matchesLifecycleChoice = (
  state: LifecycleState,
  reportedChange: boolean,
  choice: LifecycleChoice | null,
): boolean => {
  return choice === null || CHOICES[choice].matches(state, reportedChange);
};

export const lifecycleReportedChange = (finding: Finding): boolean =>
  reportsChange(finding.remediation.state);
