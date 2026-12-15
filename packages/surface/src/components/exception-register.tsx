import {
  type ExceptionArtifact,
  type ExceptionEvidence,
  type ExceptionRecord,
  type Finding,
  isUnknown,
} from "@npm-audit-visualizer/contract";
import { readableInstant } from "src/components/readable-instant";
import {
  countExceptions,
  type ExceptionCounts,
} from "src/components/visualizer/vulnerability-table/exception-summary";

type AvailableException = Extract<ExceptionEvidence, { status: "available" }>;

type ExceptionStat = {
  label: string;
  value: number;
  attention?: boolean;
};

type UnattachedRecord = {
  key: string;
  state: "Unmatched" | "Ambiguous";
  id: string;
  identity: string;
  detail: string | null;
  justification: string;
};

const AMBIGUOUS_MATCH_REASONS: Record<string, string> = {
  "range-overlap": "range overlap",
  "range-unknown": "range unknown",
  "multiple-findings": "multiple findings",
};

const sentenceEnd = (text: string): string =>
  /[.!?]$/.test(text) ? text : `${text}.`;

const exceptionIdentity = (record: ExceptionRecord): string => {
  const parts: string[] = [];

  if (record.advisoryIds.length > 0) {
    parts.push(record.advisoryIds.join(", "));
  }

  if (!isUnknown(record.package.name)) {
    parts.push(`package ${record.package.name}`);
  } else if (record.advisoryIds.length === 0) {
    parts.push(`package not supplied (${record.package.name.unknown})`);
  }

  return parts.join(" / ");
};

const exceptionJustification = (record: ExceptionRecord): string =>
  isUnknown(record.justification)
    ? `justification not supplied (${record.justification.unknown})`
    : record.justification.value;

const scopeValue = (artifact: ExceptionArtifact): string => {
  const { subject } = artifact;

  if (subject.kind === "report") {
    return "This report";
  }

  return isUnknown(subject.label)
    ? `A project, not this report alone. Label not supplied (${subject.label.unknown}).`
    : `Project ${subject.label}, not this report alone`;
};

const dayCount = (value: number): string =>
  `${value} ${value === 1 ? "day" : "days"}`;

const policyValue = (artifact: ExceptionArtifact): string => {
  const { expiryDays, reviewIntervalDays } = artifact.data.policy;

  if (
    typeof expiryDays === "number" &&
    typeof reviewIntervalDays === "number"
  ) {
    return `Expires after ${dayCount(expiryDays)} from creation · Review every ${dayCount(reviewIntervalDays)}`;
  }

  if (typeof expiryDays === "number") {
    return `Expires after ${dayCount(expiryDays)} from creation. Review interval not stated.`;
  }

  if (typeof reviewIntervalDays === "number") {
    return `Expiry not stated. Review every ${dayCount(reviewIntervalDays)}.`;
  }

  return "No expiry or review policy stated. No interval is assumed.";
};

const findingStats = (counts: ExceptionCounts): ExceptionStat[] => [
  { label: "In report", value: counts.reportedFindings },
  { label: "Reported change", value: counts.reportedChangeFindings },
  { label: "In force", value: counts.acceptedFindings },
  { label: "Expired", value: counts.expiredFindings, attention: true },
  { label: "Review due", value: counts.reviewDueFindings, attention: true },
  { label: "Unresolved", value: counts.unresolvedFindings },
];

const recordPrimaryStats = (counts: ExceptionCounts): ExceptionStat[] => [
  { label: "Total", value: counts.records.total },
  { label: "Active", value: counts.records.active },
  { label: "No expiry", value: counts.records.noExpiry },
  { label: "Disabled", value: counts.records.disabled },
  { label: "Renewed", value: counts.records.renewed },
];

const recordAttentionStats = (counts: ExceptionCounts): ExceptionStat[] => [
  { label: "Expired", value: counts.records.expired, attention: true },
  { label: "Review due", value: counts.records.reviewDue, attention: true },
  { label: "Unmatched", value: counts.records.unmatched, attention: true },
  { label: "Ambiguous", value: counts.records.ambiguous, attention: true },
  { label: "Duplicate", value: counts.records.duplicate, attention: true },
];

const unattachedRecords = (
  exceptions: AvailableException,
): UnattachedRecord[] => {
  const records: UnattachedRecord[] = [];

  exceptions.alignment.reviews.forEach((review, index) => {
    const record = exceptions.artifact.data.records[index];

    if (record === undefined) {
      return;
    }

    if (review.match.state === "unmatched") {
      records.push({
        key: `unmatched-${index}`,
        state: "Unmatched",
        id: record.id,
        identity: exceptionIdentity(record),
        detail: null,
        justification: sentenceEnd(exceptionJustification(record)),
      });
      return;
    }

    if (review.match.state === "ambiguous") {
      const reason =
        AMBIGUOUS_MATCH_REASONS[review.match.reason] ?? review.match.reason;
      records.push({
        key: `ambiguous-${index}`,
        state: "Ambiguous",
        id: record.id,
        identity: exceptionIdentity(record),
        detail: `Could apply to findings ${review.match.candidateFindingIds.join(", ")} · ${reason}.`,
        justification: sentenceEnd(exceptionJustification(record)),
      });
    }
  });

  return records;
};

const Stat = ({ stat }: { stat: ExceptionStat }) => {
  const zero = stat.value === 0;
  const attention = stat.attention === true && !zero;

  return (
    <div className="flex items-baseline gap-2">
      <dt
        className={`text-xs ${
          attention ? "font-semibold text-ink" : "text-ink-muted"
        }`}
      >
        {stat.label}
      </dt>
      <dd
        className={`num text-sm ${
          zero
            ? "text-ink-muted"
            : attention
              ? "font-semibold text-ink"
              : "text-ink"
        }`}
      >
        {stat.value}
      </dd>
    </div>
  );
};

const StatList = ({ stats }: { stats: ExceptionStat[] }) => (
  <dl className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
    {stats.map((stat) => (
      <Stat key={stat.label} stat={stat} />
    ))}
  </dl>
);

type ExceptionRegisterProps = {
  findings: readonly Finding[];
  exceptions: ExceptionEvidence | null;
};

/**
 * Artifact-level exception evidence sits inside report provenance, between the
 * report's own identity pairs and the vulnerability explorer. It is a compact
 * ledger rather than a stack of prose sentences: register metadata stays on its
 * own three-column field, finding and record counts read as separate groups,
 * and records that could not attach to a finding stay visible as structured
 * entries.
 */
export const ExceptionRegister = ({
  findings,
  exceptions,
}: ExceptionRegisterProps) => {
  if (exceptions === null) {
    return null;
  }

  if (exceptions.status === "unavailable") {
    return (
      <div className="mt-5 rounded-xl border border-line/70 bg-surface p-3 sm:p-5">
        <h3 className="eyebrow text-ink-muted">Exception register</h3>
        <p className="mt-2 break-words text-sm text-ink-muted">
          Unavailable. {exceptions.failure.detail}
        </p>
      </div>
    );
  }

  const { artifact, evaluatedAt } = exceptions;
  const counts = countExceptions(findings, exceptions);
  const unattached = unattachedRecords(exceptions);
  const evaluatedText = readableInstant(evaluatedAt);

  return (
    <div className="mt-5 rounded-xl border border-line/70 bg-surface p-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="eyebrow text-ink-muted">Exception register</h3>
        {counts === null ? null : (
          <span className="inline-flex items-baseline gap-1 rounded-full border border-line bg-subtle px-2 py-1 text-xs text-ink-muted">
            <span className="num font-semibold text-ink">
              {counts.records.total}
            </span>{" "}
            {counts.records.total === 1 ? "record" : "records"}
          </span>
        )}
      </div>

      <dl className="mt-3 grid gap-x-5 gap-y-2 border-t border-line/60 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Scope</dt>
          <dd className="break-words text-sm">{scopeValue(artifact)}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Evaluated</dt>
          <dd className="text-sm">
            <time className="num" dateTime={evaluatedAt} title={evaluatedAt}>
              {evaluatedText}
            </time>
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Policy</dt>
          <dd className="break-words text-sm">{policyValue(artifact)}</dd>
        </div>
      </dl>

      {counts === null ? null : (
        <div className="mt-3 grid gap-3 border-t border-line/60 pt-3 lg:grid-cols-2">
          <fieldset
            className="m-0 min-w-0 rounded-lg border border-line bg-canvas p-3"
            aria-label="Findings"
          >
            <h4 className="eyebrow text-ink">Findings</h4>
            <StatList stats={findingStats(counts)} />
            <p className="mt-2 text-xs text-ink-muted">
              No previous report was supplied, so no finding is counted as no
              longer reported.
            </p>
          </fieldset>
          <fieldset
            className="m-0 min-w-0 rounded-lg border border-line bg-canvas p-3"
            aria-label="Records"
          >
            <h4 className="eyebrow text-ink">Records</h4>
            <StatList stats={recordPrimaryStats(counts)} />
            <div className="mt-2 border-t border-line/60 pt-2">
              <h5 className="eyebrow text-ink-muted">Attention</h5>
              <StatList stats={recordAttentionStats(counts)} />
            </div>
          </fieldset>
        </div>
      )}

      {unattached.length === 0 ? null : (
        <div className="mt-3 border-t border-line/60 pt-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <h4 className="eyebrow text-ink">Unattached records</h4>
            <span className="num rounded-full border border-line bg-subtle px-2 py-1 text-xs text-ink-muted">
              {unattached.length}
            </span>
          </div>
          <ul className="mt-2 divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-canvas">
            {unattached.map((item) => (
              <li
                key={item.key}
                className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] sm:gap-x-2"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="eyebrow inline-flex items-center rounded-full border border-line bg-surface px-2 py-1 text-ink">
                      {item.state}
                    </span>
                    <span className="break-all font-mono text-[0.6875rem] text-ink-muted">
                      {item.id}
                    </span>
                  </p>
                  <p className="mt-1 break-words font-mono text-[0.6875rem] text-ink-muted">
                    {item.identity}
                  </p>
                  {item.detail === null ? null : (
                    <p className="mt-1 break-words text-xs text-ink-muted">
                      {item.detail}
                    </p>
                  )}
                </div>
                <p className="break-words text-sm">{item.justification}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
