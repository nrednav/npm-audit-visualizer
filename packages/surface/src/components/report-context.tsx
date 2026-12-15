import {
  type Context,
  type ExceptionEvidence,
  isUnknown,
  type LifecycleEvidence,
  type LifecycleRecord,
  type Payload,
  type Severity,
  type SourceDescriptor,
  type Timestamp,
  type Unknown,
} from "@npm-audit-visualizer/contract";
import { describeAge, describeElapsed } from "src/components/audit-age";
import { scopeLimits } from "src/components/audit-scope";
import { ExceptionRegister } from "src/components/exception-register";
import { readableInstant } from "src/components/readable-instant";
import { ResolvedTreePanel } from "src/components/resolved-tree-panel";
import { VerificationPanel } from "src/components/verification-panel";

const DIGEST_PREFIX_LENGTH = 12;

type ReportContextProps = {
  findings: Payload["findings"];
  metadata: Payload["metadata"];
  sources: Payload["sources"];
  context: Payload["context"];
  /** Absent means no lifecycle artifact was supplied. */
  lifecycle?: LifecycleEvidence | null;
  /** Absent means no exception register was supplied. */
  exceptions?: ExceptionEvidence | null;
  verification?: Payload["verification"];
  comparison?: Payload["comparison"];
  outcomes?: Payload["outcomes"];
  resolvedTree?: Payload["resolvedTree"];
  timestamps: Payload["timestamps"];
};

const severityText = (severity: Severity): string =>
  severity === "info" ? "every severity level" : `${severity} and above`;

/**
 * The counts above this line are dependencies by position, which is not the
 * same question as what the audit was asked to look at. One sentence states the
 * second so a development count can never read as part of a production-only
 * audit. Nothing is guessed: a field the artifact could not state is shown with
 * the artifact's own reason, which is why the sentence is allowed to exceed one
 * line when a reason is long. The origin sits in a parenthesis so the sentence
 * ends on its own claim rather than on an orphaned word.
 */
const coverageText = (context: Context): string => {
  const scope = isUnknown(context.dependencyScope)
    ? `scope not supplied (${context.dependencyScope.unknown})`
    : scopeLimits(context.dependencyScope);
  const threshold = isUnknown(context.severityThreshold)
    ? `severity threshold not supplied (${context.severityThreshold.unknown})`
    : severityText(context.severityThreshold);

  return `Audited: ${scope}, ${threshold} (stated by the audit context).`;
};

/**
 * The two runtime versions arrive in one artifact and are read together, so they
 * share one pair. Each half keeps its own statement or its own reason, so a
 * stated Node version cannot cover for an npm version nobody recorded.
 */
const runtimeText = (context: Context): string => {
  const npm = isUnknown(context.npmVersion)
    ? `npm not supplied (${context.npmVersion.unknown})`
    : `npm ${context.npmVersion}`;
  const node = isUnknown(context.nodeVersion)
    ? `Node not supplied (${context.nodeVersion.unknown})`
    : `Node ${context.nodeVersion}`;

  return `${npm}, ${node}`;
};

/**
 * A time that may be unknown is shown with its reason, never as a plausible
 * instant. The page has no clock of its own to offer and must not offer one.
 * A stated instant uses the same readable UTC form as the exception ledger;
 * the full ISO value stays in datetime and title.
 */
const ProvenanceInstant = ({ value }: { value: Timestamp | Unknown }) => {
  if (typeof value === "string") {
    return (
      <time className="num" dateTime={value} title={value}>
        {readableInstant(value)}
      </time>
    );
  }

  return <>not supplied ({value.unknown})</>;
};

const DEPENDENCY_LABELS: Record<string, string> = {
  prod: "Production",
  dev: "Development",
  optional: "Optional",
  peer: "Peer",
  peerOptional: "Peer optional",
  total: "Total",
};

/**
 * The only artifact a payload can name today is the audit report. Later kinds
 * get their own row rather than being folded into this one.
 */
const reportSource = (
  sources: Payload["sources"],
): SourceDescriptor | undefined =>
  sources.find((source) => source.kind === "audit-report");

/**
 * The reason is shown verbatim. Shortening it here would mean the page inventing
 * an explanation for an absence the payload already explained.
 */
const producerText = (source: SourceDescriptor): string => {
  const { name, version } = source.producer;

  if (!isUnknown(version)) {
    return `${name} ${version}`;
  }

  return `${name} (version not supplied: ${version.unknown})`;
};

/**
 * A prefix of the identity, with the whole value in a title attribute. The page
 * shows what the payload states and computes nothing: it has the bytes of a
 * payload, not of the report.
 */
const digestText = (digest: string): string => {
  const [algorithm, body] = digest.split(":");
  const shown = body.slice(0, DIGEST_PREFIX_LENGTH);

  return `${algorithm}:${shown}…`;
};

const LIFECYCLE_STATE_LABELS = {
  deprecated: "Deprecated",
  "not-deprecated": "Not deprecated",
} as const;

const valueOrReason = (value: string | Unknown): string =>
  isUnknown(value) ? `not supplied (${value.unknown})` : value;

const unmatchedRecordSentence = (record: LifecycleRecord): string => {
  const range = valueOrReason(record.range);

  return `Unmatched lifecycle record for ${record.name} (${LIFECYCLE_STATE_LABELS[record.state]}, range ${range}): ${valueOrReason(record.message)}`;
};

/**
 * Lifecycle artifact sentences for the provenance field. They are claims about
 * an artifact, not about any finding: coverage, unmatched records, ambiguity,
 * the observation instant, and a named failure all keep the artifact's own
 * scope. Nothing is said when no artifact was supplied.
 */
type LifecycleSentence = { key: string; text: string };

const lifecycleSentences = (
  lifecycle: LifecycleEvidence | null,
  now: Date,
): LifecycleSentence[] => {
  if (lifecycle === null) {
    return [];
  }

  if (lifecycle.status === "unavailable") {
    return [
      {
        key: "unavailable",
        text: `Lifecycle evidence is unavailable. ${lifecycle.failure.detail}`,
      },
    ];
  }

  const { artifact, alignment } = lifecycle;
  const examined = artifact.packagesExamined.length;
  const records = artifact.records.length;

  if (examined === 0 && records === 0) {
    return [
      {
        key: "empty",
        text: "The lifecycle artifact examined no packages and supplied no records.",
      },
    ];
  }

  const sentences: LifecycleSentence[] = [
    {
      key: "coverage",
      text: `The lifecycle artifact examined ${examined} ${examined === 1 ? "package" : "packages"} and supplied ${records} ${records === 1 ? "record" : "records"}.`,
    },
  ];

  const entries = Object.values(alignment.findings);
  const notExamined = entries.filter(
    (entry) => entry.state === "none" && entry.reason === "not-examined",
  ).length;
  const ambiguous = entries.filter(
    (entry) => entry.state === "ambiguous",
  ).length;

  if (notExamined > 0) {
    sentences.push({
      key: "not-examined",
      text: `${notExamined} ${notExamined === 1 ? "finding names a package" : "findings name packages"} this artifact did not examine.`,
    });
  }

  if (ambiguous > 0) {
    sentences.push({
      key: "ambiguous",
      text: `${ambiguous} ${ambiguous === 1 ? "finding has an ambiguous lifecycle match" : "findings have ambiguous lifecycle matches"}.`,
    });
  }

  for (const index of alignment.unmatchedRecords) {
    const record = artifact.records[index];
    if (record !== undefined) {
      sentences.push({
        key: `unmatched-${index}`,
        text: unmatchedRecordSentence(record),
      });
    }
  }

  if (isUnknown(artifact.observedAt)) {
    sentences.push({
      key: "observation",
      text: `Lifecycle observation time not supplied (${artifact.observedAt.unknown}).`,
    });
  } else {
    sentences.push({
      key: "observed",
      text: `Lifecycle observed ${artifact.observedAt}.`,
    });
    const age = describeElapsed(
      artifact.observedAt,
      now,
      "the lifecycle observation time",
    );
    if (age !== null) {
      sentences.push({
        key: "observation-age",
        text: `${age.charAt(0).toUpperCase()}${age.slice(1)}.`,
      });
    }
  }

  return sentences;
};

const ReportContext = (props: ReportContextProps) => {
  const {
    findings,
    metadata,
    sources,
    context,
    lifecycle = null,
    exceptions = null,
    verification = null,
    comparison = null,
    outcomes = [],
    resolvedTree = null,
    timestamps,
  } = props;
  const age = isUnknown(timestamps.auditTime)
    ? null
    : describeAge(timestamps.auditTime, new Date());
  const source = reportSource(sources);
  const lifecycleLines = lifecycleSentences(lifecycle, new Date());
  const entries = Object.entries(metadata.dependencies).filter(
    ([key]) => key !== "total",
  );
  const hasProvenance =
    source !== undefined ||
    lifecycle !== null ||
    exceptions !== null ||
    verification !== null ||
    comparison !== null ||
    resolvedTree !== null;

  return (
    <div className="mt-5 border-y border-line/80 py-3">
      <section aria-labelledby="scope-heading">
        {/* Two stacked rows, both top-aligned: how large the report is, and then
          which report it is. Centring a heading against a seven-row column put
          it in the middle of empty space. */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-baseline lg:gap-8">
          <h2 id="scope-heading" className="eyebrow shrink-0 text-ink-muted">
            Report scope
          </h2>

          <dl className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3 lg:flex lg:items-baseline lg:gap-8">
            {entries.map(([key, value]) => (
              <div key={key} className="flex items-baseline gap-2">
                <dt className="text-xs text-ink-muted">
                  {DEPENDENCY_LABELS[key] ?? key}
                </dt>
                <dd className="num text-sm font-semibold">{value}</dd>
              </div>
            ))}
            <div className="flex items-baseline gap-2 lg:border-l lg:border-line lg:pl-8">
              <dt className="text-xs text-ink-muted">Total</dt>
              <dd className="num text-sm font-semibold">
                {metadata.dependencies.total.toLocaleString("en-US")}
              </dd>
            </div>
          </dl>
        </div>

        {/* No context, no coverage claim: an absent artifact is not an unknown
          fact, and the counts above must not be given a scope nobody stated. */}
        {context === null ? null : (
          <p className="mt-2 max-w-[96ch] text-pretty text-sm text-ink-muted">
            {coverageText(context)}
          </p>
        )}
      </section>

      {hasProvenance ? (
        <section
          aria-labelledby="provenance-heading"
          className="mt-3 border-t border-line/60 pt-3"
        >
          <h2 id="provenance-heading" className="eyebrow text-ink-muted">
            Report provenance
          </h2>

          {source === undefined ? null : (
            /* Seven pairs are read in parallel, not as a sequence, so the field is
               three columns of structure instead of a seven-row column. */
            <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              {context === null ? null : (
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="eyebrow text-ink-muted">Project</dt>
                  {/* A reason is the one thing a truncated value must never hide:
                  "not supplied (the producer ..." tells a reader nothing. */}
                  <dd className="break-words text-sm font-semibold">
                    {isUnknown(context.projectLabel)
                      ? `not supplied (${context.projectLabel.unknown})`
                      : context.projectLabel}
                  </dd>
                </div>
              )}
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Source</dt>
                <dd className="break-words text-sm font-semibold">
                  {source.label}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Produced by</dt>
                <dd className="text-sm">{producerText(source)}</dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Identity</dt>
                <dd className="num text-sm" title={source.digest}>
                  {digestText(source.digest)}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Artifact created</dt>
                <dd className="text-sm">
                  {/* A time the report never stated stays unsaid, never guessed. */}
                  <ProvenanceInstant value={source.createdAt} />
                </dd>
              </div>
              {/* Each of these is a different instant, so each keeps its own name. */}
              <div className="flex flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Audit time</dt>
                <dd className="text-sm">
                  <ProvenanceInstant value={timestamps.auditTime} />
                </dd>
                {/* The age names its own origin, so it reads as a statement about
                the timestamp and never as evidence about the project now. */}
                {age === null ? null : (
                  <dd className="text-xs text-ink-muted">{age}</dd>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Observed</dt>
                <dd className="text-sm">
                  <ProvenanceInstant value={timestamps.observedAt} />
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="eyebrow text-ink-muted">Payload built</dt>
                <dd className="text-sm">
                  <ProvenanceInstant value={timestamps.builtAt} />
                </dd>
              </div>
              {context === null ? null : (
                <div className="flex flex-col gap-1">
                  <dt className="eyebrow text-ink-muted">Runtime</dt>
                  <dd className="text-sm">{runtimeText(context)}</dd>
                </div>
              )}
            </dl>
          )}

          {lifecycleLines.length === 0 ? null : (
            <div className="mt-3 max-w-[96ch] space-y-1 text-pretty text-sm text-ink-muted">
              {lifecycleLines.map((line) => (
                <p key={line.key} className="whitespace-pre-wrap break-words">
                  {line.text}
                </p>
              ))}
            </div>
          )}

          <ExceptionRegister findings={findings} exceptions={exceptions} />

          <VerificationPanel
            verification={verification}
            comparison={comparison}
            outcomes={outcomes}
          />

          <ResolvedTreePanel findings={findings} resolvedTree={resolvedTree} />
        </section>
      ) : null}
    </div>
  );
};

export default ReportContext;
