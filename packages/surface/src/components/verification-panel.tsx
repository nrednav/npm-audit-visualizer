import {
  type ComparisonAvailable,
  type ComparisonEntry,
  type ComparisonEvidence,
  isUnknown,
  OUTCOME_LABELS,
  type OutcomeEntry,
  type OutcomeLabel,
  type Timestamp,
  type Unknown,
  VERIFICATION_CHECKS,
  type VerificationCheckName,
  type VerificationChecks,
  type VerificationEvidence,
} from "@npm-audit-visualizer/contract";
import { readableInstant } from "src/components/readable-instant";

const CHECK_LABELS: Record<VerificationCheckName, string> = {
  resolvedTree: "Resolved tree",
  auditStatus: "Audit status",
  tests: "Tests",
  diffScope: "Diff scope",
  operatorAttribution: "Operator attribution",
};

const STATE_LABELS: Record<VerificationCheckName, Record<string, string>> = {
  resolvedTree: {
    "expected-version-only": "Expected version only",
    "mixed-versions": "Mixed versions",
    removed: "Removed",
    "rolled-back": "Rolled back",
    unknown: "Unknown",
  },
  auditStatus: {
    "still-reported": "Still reported",
    "no-longer-reported": "No longer reported",
    unknown: "Unknown",
  },
  tests: {
    pass: "Pass",
    fail: "Fail",
    "not-run": "Not run",
    unknown: "Unknown",
  },
  diffScope: {
    targeted: "Targeted",
    "unrelated-changes": "Unrelated changes",
    unknown: "Unknown",
  },
  operatorAttribution: {
    supplied: "Supplied",
    absent: "Absent",
    unknown: "Unknown",
  },
};

const ATTENTION_STATES = new Set([
  "mixed-versions",
  "fail",
  "unrelated-changes",
]);

const OUTCOME_TEXT: Record<OutcomeLabel, string> = {
  NO_LONGER_REPORTED: "No longer reported",
  STILL_REPORTED: "Still reported",
  EXCEPTION_DOCUMENTED: "Exception documented",
  ROLLED_BACK: "Rolled back",
  VERIFICATION_INCOMPLETE: "Verification incomplete",
};

const OUTCOME_ATTENTION: ReadonlySet<OutcomeLabel> = new Set([
  "ROLLED_BACK",
  "VERIFICATION_INCOMPLETE",
]);

const COMPARISON_BADGES: Record<ComparisonEntry["classification"], string> = {
  new: "New",
  persistent: "Persistent",
  "no-longer-reported": "No longer reported",
};

const CLASSIFICATION_LABELS: Record<ComparisonEntry["classification"], string> =
  {
    new: "New",
    persistent: "Persistent",
    "no-longer-reported": "No longer reported",
  };

const valueOrReason = (value: unknown): string => {
  if (isUnknown(value)) {
    return `not supplied (${value.unknown})`;
  }

  if (typeof value === "string") {
    return value;
  }

  if (
    typeof value === "object" &&
    value !== null &&
    "value" in value &&
    typeof (value as { value: unknown }).value === "string"
  ) {
    return `${(value as { value: string }).value} (asserted)`;
  }

  return "not supplied";
};

const Instant = ({ value }: { value: Timestamp | Unknown }) =>
  typeof value === "string" ? (
    <time className="num" dateTime={value} title={value}>
      {readableInstant(value)}
    </time>
  ) : (
    <>not supplied ({value.unknown})</>
  );

type CheckView = {
  name: VerificationCheckName;
  label: string;
  stateLabel: string;
  stateKnown: boolean;
  attention: boolean;
  evidenceText: string;
  sourceText: string;
  observed: Timestamp | Unknown;
};

const unknownTimestamp: Unknown = {
  unknown: "the check was not supplied in the artifact",
};

const checkView = (
  name: VerificationCheckName,
  checks: VerificationChecks,
): CheckView => {
  const check = checks[name];

  if (check === undefined) {
    return {
      name,
      label: CHECK_LABELS[name],
      stateLabel: "Not supplied",
      stateKnown: false,
      attention: false,
      evidenceText: "This check was not supplied in the artifact.",
      sourceText: "not supplied",
      observed: unknownTimestamp,
    };
  }

  const state = String(check.state);
  const stateLabel = STATE_LABELS[name][state] ?? state;

  return {
    name,
    label: CHECK_LABELS[name],
    stateLabel,
    stateKnown: state !== "unknown",
    attention: ATTENTION_STATES.has(state),
    evidenceText: valueOrReason(check.evidence),
    sourceText: valueOrReason(check.source),
    observed: check.observedAt,
  };
};

const CheckList = ({ checks }: { checks: VerificationChecks }) => (
  <ul className="mt-2 divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-canvas">
    {VERIFICATION_CHECKS.map((name) => {
      const view = checkView(name, checks);

      return (
        <li key={view.name} className="px-3 py-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="eyebrow text-ink-muted">{view.label}</span>
            <span
              className={`text-sm ${
                view.attention
                  ? "font-semibold text-ink"
                  : view.stateKnown
                    ? "text-ink"
                    : "text-ink-muted"
              }`}
            >
              {view.stateLabel}
            </span>
          </div>
          <p className="mt-1 break-words text-sm">{view.evidenceText}</p>
          <p className="mt-1 break-words text-xs text-ink-muted">
            Source: {view.sourceText} · Observed:{" "}
            <Instant value={view.observed} />
          </p>
        </li>
      );
    })}
  </ul>
);

const Stat = ({
  label,
  value,
  attention = false,
}: {
  label: string;
  value: number;
  attention?: boolean;
}) => {
  const zero = value === 0;
  const strong = attention && !zero;

  return (
    <div className="flex items-baseline gap-2">
      <dt
        className={`text-xs ${strong ? "font-semibold text-ink" : "text-ink-muted"}`}
      >
        {label}
      </dt>
      <dd
        className={`num text-sm ${
          zero
            ? "text-ink-muted"
            : strong
              ? "font-semibold text-ink"
              : "text-ink"
        }`}
      >
        {value}
      </dd>
    </div>
  );
};

const StatList = ({
  stats,
}: {
  stats: Array<{ label: string; value: number; attention?: boolean }>;
}) => (
  <dl className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
    {stats.map((stat) => (
      <Stat
        key={stat.label}
        label={stat.label}
        value={stat.value}
        attention={stat.attention}
      />
    ))}
  </dl>
);

const outcomeCounts = (
  outcomes: readonly OutcomeEntry[],
): Array<{ label: string; value: number; attention?: boolean }> =>
  OUTCOME_LABELS.map((label) => ({
    label: OUTCOME_TEXT[label],
    value: outcomes.filter((entry) => entry.outcome === label).length,
    attention: OUTCOME_ATTENTION.has(label),
  }));

const outcomeDetails = (outcomes: readonly OutcomeEntry[]): OutcomeEntry[] =>
  outcomes.filter(
    (entry) =>
      entry.outcome === "EXCEPTION_DOCUMENTED" ||
      entry.outcome === "ROLLED_BACK" ||
      entry.outcome === "VERIFICATION_INCOMPLETE",
  );

const comparisonStats = (
  comparison: ComparisonAvailable,
): Array<{ label: string; value: number }> => [
  { label: "New", value: comparison.counts.new },
  { label: "Persistent", value: comparison.counts.persistent },
  { label: "No longer reported", value: comparison.counts.noLongerReported },
];

const changeLines = (entry: ComparisonEntry): string[] => {
  const lines: string[] = [];

  if (entry.flags.includes("range-changed")) {
    lines.push(
      `Range changed from ${entry.previous?.range ?? "not stated"} to ${entry.current?.range ?? "not stated"}.`,
    );
  }

  if (entry.flags.includes("advisory-identity-changed")) {
    lines.push("Advisory identity changed between the two reports.");
  }

  if (entry.flags.includes("advisory-identity-appears-elsewhere")) {
    lines.push(
      `Same advisory identity appears under ${entry.relatedKeys.join(", ")}.`,
    );
  }

  return lines;
};

const ComparisonList = ({
  comparison,
}: {
  comparison: ComparisonAvailable;
}) => {
  const changed = comparison.entries.filter(
    (entry) => entry.classification !== "persistent" || entry.flags.length > 0,
  );

  return (
    <section
      aria-label="Before and after"
      className="mt-3 border-t border-line/60 pt-3"
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <h4 className="eyebrow text-ink">Before and after</h4>
        <span className="rounded-full border border-line bg-subtle px-2 py-1 font-mono text-[0.6875rem] text-ink-muted">
          {comparison.previousLabel}
        </span>
      </div>
      <StatList stats={comparisonStats(comparison)} />
      {changed.length === 0 ? (
        <p className="mt-2 text-xs text-ink-muted">
          No new, no-longer-reported, or flagged findings in the comparison.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-canvas">
          {changed.map((entry) => {
            const side = entry.current ?? entry.previous;
            const advisories =
              side === null || side.advisories.length === 0
                ? "No advisory identity recorded"
                : side.advisories.join(", ");
            const lines = changeLines(entry);

            return (
              <li
                key={entry.key}
                className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] sm:gap-x-2"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="eyebrow inline-flex items-center rounded-full border border-line bg-surface px-2 py-1 text-ink">
                      {COMPARISON_BADGES[entry.classification]}
                    </span>
                    <span className="break-words text-sm font-semibold">
                      {entry.name}
                    </span>
                    {entry.key === entry.name ? null : (
                      <span className="break-all font-mono text-[0.6875rem] text-ink-muted">
                        {entry.key}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 break-words font-mono text-[0.6875rem] text-ink-muted">
                    {advisories}
                  </p>
                </div>
                <div className="min-w-0">
                  {lines.length === 0 ? (
                    <p className="text-sm">
                      {CLASSIFICATION_LABELS[entry.classification]} in the
                      comparison.
                    </p>
                  ) : (
                    lines.map((line) => (
                      <p key={line} className="break-words text-sm">
                        {line}
                      </p>
                    ))
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 space-y-1">
        {comparison.limitations.map((limitation) => (
          <p key={limitation} className="break-words text-xs text-ink-muted">
            {limitation}
          </p>
        ))}
      </div>
    </section>
  );
};

const scopeText = (
  verification: Extract<VerificationEvidence, { status: "available" }>,
): string => {
  const { subject } = verification.artifact;

  return subject.kind === "report"
    ? "This report"
    : "This report and the previous report";
};

type VerificationPanelProps = {
  verification?: VerificationEvidence | null;
  comparison?: ComparisonEvidence | null;
  outcomes?: readonly OutcomeEntry[];
};

/**
 * Verification evidence sits inside report provenance, after the exception
 * register. Checks keep their own states and supporting sentences; outcomes and
 * the before-and-after comparison stay separate counts and lists. The panel
 * uses existing type, spacing, and colour roles and no severity hue.
 */
export const VerificationPanel = ({
  verification = null,
  comparison = null,
  outcomes = [],
}: VerificationPanelProps) => {
  if (verification === null && comparison === null) {
    return null;
  }

  const available = verification?.status === "available" ? verification : null;
  const details = outcomeDetails(outcomes);
  const showOutcomes =
    outcomes.length > 0 || comparison?.status === "available";

  return (
    <div className="mt-3 rounded-xl border border-line/70 bg-surface p-3 sm:p-5">
      <h3 className="eyebrow text-ink-muted">Verification evidence</h3>

      {verification === null ? (
        <p className="mt-2 text-sm text-ink-muted">
          No verification artifact was supplied.
        </p>
      ) : null}

      {verification?.status === "unavailable" ? (
        <div className="mt-3 rounded-lg border border-line bg-canvas p-3">
          <h4 className="eyebrow text-ink">Verification artifact</h4>
          <p className="mt-2 break-words text-sm text-ink-muted">
            Unavailable. {verification.failure.detail}
          </p>
        </div>
      ) : null}

      {available === null ? null : (
        <>
          <dl className="mt-3 grid gap-x-5 gap-y-2 border-t border-line/60 pt-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="eyebrow text-ink-muted">Scope</dt>
              <dd className="break-words text-sm">{scopeText(available)}</dd>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="eyebrow text-ink-muted">Producer</dt>
              <dd className="break-words text-sm">
                {available.artifact.producer.name}{" "}
                {valueOrReason(available.artifact.producer.version)}
              </dd>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="eyebrow text-ink-muted">Created</dt>
              <dd className="break-words text-sm">
                <Instant value={available.artifact.createdAt} />
              </dd>
            </div>
          </dl>

          <div className="mt-3 grid gap-3 border-t border-line/60 pt-3 lg:grid-cols-2">
            <fieldset
              className="m-0 min-w-0 rounded-lg border border-line bg-canvas p-3"
              aria-label="Checks"
            >
              <h4 className="eyebrow text-ink">Checks</h4>
              <CheckList checks={available.artifact.data.checks} />
            </fieldset>

            <fieldset
              className="m-0 min-w-0 rounded-lg border border-line bg-canvas p-3"
              aria-label="Outcomes"
            >
              <h4 className="eyebrow text-ink">Outcomes</h4>
              <StatList stats={outcomeCounts(outcomes)} />
              <p className="mt-2 text-xs text-ink-muted">
                No outcome label claims the project is safe or that a finding
                was fixed.
              </p>
            </fieldset>
          </div>
        </>
      )}

      {available === null && showOutcomes ? (
        <fieldset
          className="m-0 mt-3 min-w-0 rounded-lg border border-line bg-canvas p-3"
          aria-label="Outcomes"
        >
          <h4 className="eyebrow text-ink">Outcomes</h4>
          <StatList stats={outcomeCounts(outcomes)} />
          <p className="mt-2 text-xs text-ink-muted">
            No outcome label claims the project is safe or that a finding was
            fixed.
          </p>
        </fieldset>
      ) : null}

      {details.length === 0 ? null : (
        <div className="mt-3 border-t border-line/60 pt-3">
          <h4 className="eyebrow text-ink">Outcome details</h4>
          <ul className="mt-2 divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-canvas">
            {details.map((entry) => (
              <li
                key={`${entry.key}-${entry.outcome}`}
                className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] sm:gap-x-2"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="eyebrow inline-flex items-center rounded-full border border-line bg-surface px-2 py-1 text-ink">
                      {OUTCOME_TEXT[entry.outcome]}
                    </span>
                    <span className="break-words text-sm font-semibold">
                      {entry.name}
                    </span>
                    {entry.key === entry.name ? null : (
                      <span className="break-all font-mono text-[0.6875rem] text-ink-muted">
                        {entry.key}
                      </span>
                    )}
                  </p>
                </div>
                <p className="break-words text-sm">{entry.basis}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {comparison === null ? (
        <p className="mt-3 border-t border-line/60 pt-3 text-xs text-ink-muted">
          No previous report was supplied, so no finding is classified as new or
          no longer reported.
        </p>
      ) : null}

      {comparison?.status === "unavailable" ? (
        <div className="mt-3 rounded-lg border border-line bg-canvas p-3">
          <h4 className="eyebrow text-ink">Before and after</h4>
          <p className="mt-2 break-words text-sm text-ink-muted">
            Unavailable. {comparison.failure.detail}
          </p>
        </div>
      ) : null}

      {comparison?.status === "available" ? (
        <ComparisonList comparison={comparison} />
      ) : null}
    </div>
  );
};
