import {
  candidateOverridesForFinding,
  type Finding,
  type FindingTreeAlignment,
  indexResolvedTree,
  isUnknown,
  type OverrideCandidate,
  type ResolvedTreeArtifact,
  type ResolvedTreeAvailable,
  type ResolvedTreeEvidence,
  type ResolvedTreeInstance,
  type Timestamp,
  type Unknown,
} from "@npm-audit-visualizer/contract";
import { useMemo, useState } from "react";
import { readableInstant } from "src/components/readable-instant";

const ALIGNMENT_LABELS: Record<FindingTreeAlignment["state"], string> = {
  aligned: "Aligned",
  unmatched: "Unmatched",
  ambiguous: "Ambiguous",
  "version-mismatched": "Version mismatched",
};

const ALIGNMENT_ORDER: FindingTreeAlignment["state"][] = [
  "aligned",
  "unmatched",
  "ambiguous",
  "version-mismatched",
];

const REASON_LABELS = {
  "range-empty": "the finding states no vulnerable range",
  "range-unreadable": "the finding range could not be read",
  "version-unknown": "an installed version was not stated",
} as const;

const SCOPE_LABELS: Record<OverrideCandidate["kind"], string> = {
  global: "Global",
  "parent-scoped": "Parent-scoped",
  "deeply-nested": "Deeply nested",
  "version-conditional": "Version-conditional",
};

const LIST_LIMIT = 12;

const Instant = ({ value }: { value: Timestamp | Unknown }) =>
  typeof value === "string" ? (
    <time className="num" dateTime={value} title={value}>
      {readableInstant(value)}
    </time>
  ) : (
    <>not supplied ({value.unknown})</>
  );

const versionText = (instance: ResolvedTreeInstance): string =>
  isUnknown(instance.version)
    ? `version not supplied (${instance.version.unknown})`
    : instance.version;

const rootText = (artifact: ResolvedTreeArtifact): string => {
  const name = isUnknown(artifact.root.name)
    ? `not supplied (${artifact.root.name.unknown})`
    : artifact.root.name;
  const version = isUnknown(artifact.root.version)
    ? `version not supplied (${artifact.root.version.unknown})`
    : artifact.root.version;

  return isUnknown(artifact.root.name) || isUnknown(artifact.root.version)
    ? `${name}, ${version}`
    : `${name}@${version}`;
};

const instanceLine = (instance: ResolvedTreeInstance): string =>
  `${instance.name}@${versionText(instance)} — ${instance.path}`;

const bounded = <T,>(items: readonly T[]): { shown: T[]; omitted: number } => ({
  shown: items.slice(0, LIST_LIMIT),
  omitted: Math.max(0, items.length - LIST_LIMIT),
});

const ListBlock = ({
  label,
  items,
  empty,
}: {
  label: string;
  items: string[];
  empty?: string;
}) => {
  const { shown, omitted } = bounded(items);

  return (
    <div className="mt-2">
      <h5 className="eyebrow text-ink-muted">{label}</h5>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">{empty ?? "None."}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {shown.map((item) => (
            <li key={item} className="break-words text-sm">
              {item}
            </li>
          ))}
          {omitted > 0 ? (
            <li className="text-xs text-ink-muted">
              {omitted} more not listed.
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );
};

const candidateLabel = (candidate: OverrideCandidate): string => {
  switch (candidate.kind) {
    case "global":
      return `Global: ${candidate.packageName}`;
    case "parent-scoped":
      return `Under parent ${candidate.parentName ?? "not named"}: ${candidate.packageName}`;
    case "deeply-nested":
      return `Nested under ${(candidate.ancestorChain ?? []).join(" > ")}: ${candidate.packageName}`;
    case "version-conditional":
      return `Version-conditional ${candidate.packageName}@${candidate.range ?? "range not stated"}`;
  }
};

const targetText = (candidate: OverrideCandidate): string =>
  typeof candidate.targetVersion === "string"
    ? `Target version: ${candidate.targetVersion}`
    : `Target version not supplied (${candidate.targetVersion.unknown})`;

const nameOf = (
  artifact: ResolvedTreeArtifact,
  id: string,
  byId: Map<string, ResolvedTreeInstance>,
): string => {
  if (id === artifact.root.id) {
    return isUnknown(artifact.root.name) ? "project root" : artifact.root.name;
  }
  const instance = byId.get(id);
  return instance === undefined
    ? id
    : `${instance.name}@${versionText(instance)}`;
};

const countByState = (
  findings: readonly Finding[],
  alignment: ResolvedTreeAvailable["alignment"],
): Record<FindingTreeAlignment["state"], number> => {
  const counts: Record<FindingTreeAlignment["state"], number> = {
    aligned: 0,
    unmatched: 0,
    ambiguous: 0,
    "version-mismatched": 0,
  };

  for (const finding of findings) {
    const state = alignment.findings[finding.id]?.state ?? "unmatched";
    counts[state] += 1;
  }
  return counts;
};

const AlignmentRow = ({
  finding,
  alignment,
  artifact,
  byId,
}: {
  finding: Finding;
  alignment: FindingTreeAlignment;
  artifact: ResolvedTreeArtifact;
  byId: Map<string, ResolvedTreeInstance>;
}) => {
  let detail: string;
  if (alignment.state === "ambiguous") {
    detail = `Alignment is ambiguous because ${REASON_LABELS[alignment.reason]}. Candidates: ${alignment.candidates.map((id) => nameOf(artifact, id, byId)).join(", ")}.`;
  } else if (alignment.state === "version-mismatched") {
    detail = `Tree instances exist but none falls inside ${finding.range}: ${alignment.instances.map((id) => nameOf(artifact, id, byId)).join(", ")}.`;
  } else {
    detail = `No package instance named ${finding.name} is in the resolved tree.`;
  }

  return (
    <li className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] sm:gap-x-2">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="eyebrow inline-flex items-center rounded-full border border-line bg-surface px-2 py-1 font-semibold text-ink">
            {ALIGNMENT_LABELS[alignment.state]}
          </span>
          <span className="break-words text-sm font-semibold">
            {finding.name}
          </span>
          <span className="break-words font-mono text-[0.6875rem] text-ink-muted">
            {finding.range}
          </span>
        </p>
      </div>
      <p className="break-words text-sm">{detail}</p>
    </li>
  );
};

const CandidateBlock = ({
  candidate,
  artifact,
  byId,
}: {
  candidate: OverrideCandidate;
  artifact: ResolvedTreeArtifact;
  byId: Map<string, ResolvedTreeInstance>;
}) => {
  const affected = candidate.affectedInstances.flatMap((id) => {
    const instance = byId.get(id);
    return instance === undefined ? [] : [instanceLine(instance)];
  });
  const subtree = candidate.affectedSubtree.flatMap((id) => {
    const instance = byId.get(id);
    return instance === undefined ? [] : [instanceLine(instance)];
  });
  const untouched = candidate.untouchedSamePackage.flatMap((id) => {
    const instance = byId.get(id);
    return instance === undefined ? [] : [instanceLine(instance)];
  });
  const unresolved = candidate.unresolvedInstances.flatMap((id) => {
    const instance = byId.get(id);
    return instance === undefined ? [] : [instanceLine(instance)];
  });
  const direct = candidate.directConsumers.map((id) =>
    nameOf(artifact, id, byId),
  );
  const shared = candidate.sharedConsumers.map((id) =>
    nameOf(artifact, id, byId),
  );

  return (
    <fieldset className="m-0 min-w-0 rounded-lg border border-line bg-canvas p-3">
      <legend className="eyebrow px-1 text-ink">
        {SCOPE_LABELS[candidate.kind]}
      </legend>
      <p className="break-words text-sm font-semibold">
        {candidateLabel(candidate)}
      </p>
      <p className="mt-1 break-words text-xs text-ink-muted">
        {targetText(candidate)}. Candidate scope, not a recommendation.
      </p>
      <dl className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <div className="flex items-baseline gap-1">
          <dt className="text-xs text-ink-muted">Affected</dt>
          <dd className="num font-semibold">
            {candidate.affectedInstances.length}
          </dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="text-xs text-ink-muted">Subtree</dt>
          <dd className="num font-semibold">
            {candidate.affectedSubtree.length}
          </dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="text-xs text-ink-muted">Direct consumers</dt>
          <dd className="num font-semibold">
            {candidate.directConsumers.length}
          </dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="text-xs text-ink-muted">Shared consumers</dt>
          <dd className="num font-semibold">
            {candidate.sharedConsumers.length}
          </dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="text-xs text-ink-muted">Untouched same package</dt>
          <dd className="num font-semibold">
            {candidate.untouchedSamePackage.length}
          </dd>
        </div>
      </dl>
      <ListBlock label="Affected instances" items={affected} />
      <ListBlock label="Affected subtree" items={subtree} />
      <ListBlock label="Direct consumers" items={direct} />
      <ListBlock
        label="Shared consumers"
        items={shared}
        empty="No package in this tree reaches two or more affected instances."
      />
      <ListBlock
        label="Untouched same package"
        items={untouched}
        empty="No other instance of this package is outside this scope."
      />
      {unresolved.length === 0 ? null : (
        <ListBlock label="Unresolved instances" items={unresolved} />
      )}
    </fieldset>
  );
};

type ResolvedTreePanelProps = {
  findings: readonly Finding[];
  resolvedTree?: ResolvedTreeEvidence | null;
};

/**
 * Resolved-tree evidence sits inside report provenance, after verification
 * evidence. It is a separate map from the audit-derived graph and renders only
 * a focused view for the selected aligned finding, never the whole tree by
 * default. Candidate override scopes are structural candidates, never
 * recommendations, and peer or runtime compatibility is never inferred.
 */
export const ResolvedTreePanel = ({
  findings,
  resolvedTree = null,
}: ResolvedTreePanelProps) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const available = resolvedTree?.status === "available" ? resolvedTree : null;
  const index = useMemo(
    () => (available === null ? null : indexResolvedTree(available.artifact)),
    [available],
  );

  if (resolvedTree === null) {
    return null;
  }

  return (
    <div className="mt-5 rounded-xl border border-line/70 bg-surface p-3 sm:p-5">
      <h3 className="eyebrow text-ink-muted">Resolved tree</h3>

      {resolvedTree.status === "unavailable" ? (
        <div className="mt-3 rounded-lg border border-line bg-canvas p-3">
          <h4 className="eyebrow text-ink">Resolved-tree artifact</h4>
          <p className="mt-2 break-words text-sm text-ink-muted">
            Unavailable. {resolvedTree.failure.detail}
          </p>
        </div>
      ) : null}

      {available === null || index === null ? null : (
        <ResolvedTreeAvailableView
          findings={findings}
          available={available}
          index={index}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      )}
    </div>
  );
};

const ResolvedTreeAvailableView = ({
  findings,
  available,
  index,
  selectedId,
  onSelect,
}: {
  findings: readonly Finding[];
  available: ResolvedTreeAvailable;
  index: ReturnType<typeof indexResolvedTree>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) => {
  const { artifact, alignment } = available;
  const counts = countByState(findings, alignment);
  const nonAligned = findings.flatMap((finding) => {
    const entry = alignment.findings[finding.id];
    if (entry === undefined || entry.state === "aligned") return [];
    return [{ finding, alignment: entry }];
  });
  const alignedFindings = findings.filter(
    (finding) => alignment.findings[finding.id]?.state === "aligned",
  );
  const selected =
    alignedFindings.find((finding) => finding.id === selectedId) ??
    alignedFindings[0] ??
    null;
  const selectedAlignment =
    selected === null ? null : (alignment.findings[selected.id] ?? null);
  const overrides =
    selected === null || selectedAlignment === null
      ? null
      : candidateOverridesForFinding(
          artifact,
          index,
          selected,
          selectedAlignment,
        );
  const workspaceCount = artifact.instances.filter(
    (instance) => instance.workspace,
  ).length;

  const malformed = artifact.instances.filter(
    (instance) =>
      instance.flags.extraneous ||
      instance.flags.invalid ||
      instance.flags.missing,
  );

  return (
    <>
      <p className="mt-2 max-w-[96ch] text-pretty text-sm text-ink-muted">
        A separate map from the audit-derived graph. This tree is the installed
        package tree from the supplied artifact; the audit graph comes only from
        npm-reported via relationships.
      </p>

      <dl className="mt-3 grid gap-x-5 gap-y-2 border-t border-line/60 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Root package</dt>
          <dd className="break-words text-sm">{rootText(artifact)}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Observed</dt>
          <dd className="break-words text-sm">
            <Instant value={artifact.observedAt} />
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Created</dt>
          <dd className="break-words text-sm">
            <Instant value={artifact.createdAt} />
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Producer</dt>
          <dd className="break-words text-sm">
            {artifact.producer.name}{" "}
            {isUnknown(artifact.producer.version)
              ? `(version not supplied: ${artifact.producer.version.unknown})`
              : artifact.producer.version}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Instances</dt>
          <dd className="num text-sm">{artifact.instances.length}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Relationships</dt>
          <dd className="num text-sm">{artifact.edges.length}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Tree problems</dt>
          <dd className="num text-sm">{artifact.problems.length}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Workspace packages</dt>
          <dd className="num text-sm">{workspaceCount}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="eyebrow text-ink-muted">Flagged instances</dt>
          <dd className="num text-sm">{malformed.length}</dd>
        </div>
      </dl>

      {artifact.problems.length === 0 && malformed.length === 0 ? (
        <p className="mt-2 text-xs text-ink-muted">
          The artifact reported no tree problems and no extraneous, invalid, or
          missing instances.
        </p>
      ) : (
        <div className="mt-3 rounded-lg border border-line bg-canvas p-3">
          <h4 className="eyebrow text-ink">Reported tree problems</h4>
          {artifact.problems.length === 0 ? (
            <p className="mt-2 text-sm text-ink-muted">
              No problem sentence was reported.
            </p>
          ) : (
            <ListBlock label="Problems" items={artifact.problems} />
          )}
          {malformed.length === 0 ? null : (
            <ListBlock
              label="Flagged instances"
              items={malformed.map((instance) => {
                const flags = [
                  instance.flags.extraneous ? "extraneous" : null,
                  instance.flags.invalid ? "invalid" : null,
                  instance.flags.missing ? "missing" : null,
                ].filter((flag): flag is string => flag !== null);
                return `${instanceLine(instance)} (${flags.join(", ")})`;
              })}
            />
          )}
        </div>
      )}

      <div className="mt-3 border-t border-line/60 pt-3">
        <h4 className="eyebrow text-ink">Alignment</h4>
        <dl className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {ALIGNMENT_ORDER.map((state) => (
            <div key={state} className="flex items-baseline gap-2">
              <dt
                className={`text-xs ${
                  state !== "aligned" && counts[state] > 0
                    ? "font-semibold text-ink"
                    : "text-ink-muted"
                }`}
              >
                {ALIGNMENT_LABELS[state]}
              </dt>
              <dd
                className={`num text-sm ${
                  counts[state] === 0
                    ? "text-ink-muted"
                    : state !== "aligned"
                      ? "font-semibold text-ink"
                      : "text-ink"
                }`}
              >
                {counts[state]}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 max-w-[96ch] text-xs text-ink-muted">
          A finding is aligned when a same-name installed instance falls inside
          its vulnerable range. Unmatched, ambiguous, and version-mismatched
          findings stay visible; no match is forced.
        </p>

        {nonAligned.length === 0 ? null : (
          <ul className="mt-2 divide-y divide-line/60 overflow-hidden rounded-lg border border-line bg-canvas">
            {nonAligned.map(({ finding, alignment: entry }) => (
              <AlignmentRow
                key={`${finding.id}-${entry.state}`}
                finding={finding}
                alignment={entry}
                artifact={artifact}
                byId={index.byId}
              />
            ))}
          </ul>
        )}

        {selected === null ? (
          <p className="mt-3 text-sm text-ink-muted">
            No reported finding is aligned to a package instance in this tree.
          </p>
        ) : (
          <div className="mt-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-3">
              <label
                htmlFor="resolved-tree-finding"
                className="flex min-w-0 flex-1 flex-col gap-1"
              >
                <span className="eyebrow text-ink-muted">Focused finding</span>
                <select
                  id="resolved-tree-finding"
                  value={selected.id}
                  onChange={(event) => onSelect(event.target.value)}
                  className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink focus:border-teal/50 focus-visible:ring-2 focus-visible:ring-teal/20"
                >
                  {alignedFindings.map((finding) => (
                    <option key={finding.id} value={finding.id}>
                      {finding.name} ({finding.severity})
                    </option>
                  ))}
                </select>
              </label>
              <p className="max-w-[60ch] text-xs text-ink-muted">
                Only this finding's parents, dependents, and candidate scopes
                are shown; the full tree is not rendered.
              </p>
            </div>

            {selectedAlignment?.state !== "aligned" ||
            overrides === null ? null : (
              <div className="mt-3 rounded-lg border border-line bg-canvas p-3">
                <h4 className="eyebrow text-ink">Focused tree view</h4>
                <p className="mt-2 break-words text-sm">
                  <span className="font-semibold">{selected.name}</span>{" "}
                  <span className="font-mono text-xs text-ink-muted">
                    {selected.range}
                  </span>
                  {selectedAlignment.outsideRange.length === 0 ? null : (
                    <span className="block text-xs text-ink-muted">
                      Outside the vulnerable range:{" "}
                      {selectedAlignment.outsideRange
                        .map((id) => nameOf(artifact, id, index.byId))
                        .join(", ")}
                      .
                    </span>
                  )}
                </p>

                <ListBlock
                  label="Aligned instances"
                  items={selectedAlignment.instances.flatMap((id) => {
                    const instance = index.byId.get(id);
                    return instance === undefined
                      ? []
                      : [instanceLine(instance)];
                  })}
                />
                <ListBlock
                  label="Direct consumers"
                  items={uniqueStrings(
                    selectedAlignment.instances.flatMap(
                      (id) => index.parents.get(id) ?? [],
                    ),
                  ).map((id) => nameOf(artifact, id, index.byId))}
                />
                <ListBlock
                  label="Dependents"
                  items={uniqueStrings(
                    selectedAlignment.instances.flatMap(
                      (id) => index.children.get(id) ?? [],
                    ),
                  ).map((id) => nameOf(artifact, id, index.byId))}
                  empty="No direct dependent is recorded under these instances."
                />

                <div className="mt-3 border-t border-line/60 pt-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h5 className="eyebrow text-ink">
                      Candidate override scopes
                    </h5>
                    <span className="text-xs text-ink-muted">
                      Candidates for external review, never recommendations.
                    </span>
                  </div>
                  <div className="mt-2 grid gap-3">
                    {overrides.candidates.map((candidate) => (
                      <CandidateBlock
                        key={candidate.id}
                        candidate={candidate}
                        artifact={artifact}
                        byId={index.byId}
                      />
                    ))}
                  </div>
                  {overrides.omitted.parentScoped > 0 ||
                  overrides.omitted.deeplyNested > 0 ? (
                    <p className="mt-2 text-xs text-ink-muted">
                      {overrides.omitted.parentScoped} further parent-scoped and{" "}
                      {overrides.omitted.deeplyNested} further deeply nested
                      candidates are not shown.
                    </p>
                  ) : null}
                  <p className="mt-2 max-w-[96ch] text-xs text-ink-muted">
                    Peer constraints and runtime behavior remain unknown. This
                    artifact does not show that a candidate version is
                    compatible.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};

const uniqueStrings = (values: readonly string[]): string[] =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));
