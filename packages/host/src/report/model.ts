import {
  type Advisory,
  type AuditReport,
  type ComparisonEvidence,
  type Context,
  type DependencyGraph,
  type ExceptionEvidence,
  type Finding,
  type GraphEdge,
  type GraphNode,
  type LifecycleEvidence,
  type OutcomeEntry,
  PAYLOAD_SCHEMA_VERSION,
  type Payload,
  type Remediation,
  type ReportedVulnerability,
  type ResolvedTreeEvidence,
  type Severity,
  type SourceDescriptor,
  severityRank,
  type Timestamps,
  type VerificationEvidence,
} from "@npm-audit-visualizer/contract";

const isAdvisory = (entry: unknown): entry is Advisory =>
  typeof entry === "object" && entry !== null;

const isPackageName = (entry: unknown): entry is string =>
  typeof entry === "string";

const named = (
  fixAvailable: Exclude<
    ReportedVulnerability["fixAvailable"],
    boolean | undefined
  >,
): Remediation | null => {
  if (fixAvailable.name === "" || fixAvailable.version === "") {
    return null;
  }

  const target = { name: fixAvailable.name, version: fixAvailable.version };

  return fixAvailable.isSemVerMajor
    ? { state: "major-change-reported", target }
    : { state: "change-reported", target };
};

/**
 * npm reports a change in three shapes, and only two of them name a target. The
 * mapping is total: `true` says a change exists without saying to what, which is
 * not the same claim as `false`, and an empty string is a name npm did not give.
 */
const toRemediation = (
  fixAvailable: ReportedVulnerability["fixAvailable"],
): Remediation => {
  if (typeof fixAvailable === "object") {
    return (
      named(fixAvailable) ?? { state: "change-target-incomplete", target: null }
    );
  }

  if (fixAvailable === true) {
    return { state: "change-target-incomplete", target: null };
  }

  return { state: "no-reported-change", target: null };
};

const toFinding = (
  id: string,
  vulnerability: ReportedVulnerability,
): Finding => ({
  id,
  name: vulnerability.name,
  severity: vulnerability.severity,
  direct: vulnerability.isDirect,
  range: vulnerability.range,
  paths: [...vulnerability.nodes],
  via: vulnerability.via.filter(isPackageName),
  effects:
    vulnerability.effects === undefined ? [] : [...vulnerability.effects],
  advisories: vulnerability.via.filter(isAdvisory),
  remediation: toRemediation(vulnerability.fixAvailable),
});

const byUrgency = (left: Finding, right: Finding): number => {
  const difference = severityRank(right.severity) - severityRank(left.severity);

  return difference === 0 ? left.name.localeCompare(right.name) : difference;
};

/**
 * Only a string `via` entry names a package that introduces this vulnerability,
 * so only those become edges. An advisory's `name` is the vulnerable package
 * itself, and an edge from a package to itself carries no relation. `effects`
 * is the same relation stated from the other end, so using both would draw
 * every chain twice in opposite directions.
 *
 * Nodes and edges are sorted so the payload is a function of the report's
 * content rather than of its key order. Two runs over the same report then
 * produce identical JSON.
 */
const byNodeUrgency = (left: GraphNode, right: GraphNode): number => {
  const leftRank = left.severity === null ? 0 : severityRank(left.severity);
  const rightRank = right.severity === null ? 0 : severityRank(right.severity);

  return rightRank - leftRank || left.id.localeCompare(right.id);
};

const byEdgeOrder = (left: GraphEdge, right: GraphEdge): number => {
  return left.from.localeCompare(right.from) || left.to.localeCompare(right.to);
};
/**
 * The edges are computed from `via` and `nodes`, so the graph's origin is derived
 * and its basis is those relationships. The note says what the graph omits,
 * because a reader who is not told will read an absent package as an absent
 * dependency, which this graph cannot show.
 */
const GRAPH_DERIVATION = {
  origin: "derived",
  basis: "audit-via",
  note: "Derived from the via relationships npm reported. This is not a complete dependency tree: a package npm did not report is absent.",
} as const;

const buildGraph = (report: AuditReport): DependencyGraph => {
  const nodes = new Map<string, GraphNode>();
  const edges: DependencyGraph["edges"] = [];
  const drawn = new Set<string>();

  const severityOf = (id: string): Severity | null =>
    report.vulnerabilities[id]?.severity ?? null;

  for (const [id, vulnerability] of Object.entries(report.vulnerabilities)) {
    nodes.set(id, {
      id,
      name: vulnerability.name,
      severity: vulnerability.severity,
    });
  }

  for (const [id, vulnerability] of Object.entries(report.vulnerabilities)) {
    for (const entry of vulnerability.via) {
      if (!isPackageName(entry)) {
        continue;
      }

      if (!nodes.has(entry)) {
        nodes.set(entry, {
          id: entry,
          name: entry,
          severity: severityOf(entry),
        });
      }

      const key = `${id}\u0000${entry}`;

      if (drawn.has(key)) {
        continue;
      }

      drawn.add(key);
      edges.push({ from: id, to: entry });
    }
  }

  return {
    nodes: [...nodes.values()].sort(byNodeUrgency),
    edges: edges.sort(byEdgeOrder),
    derivation: GRAPH_DERIVATION,
  };
};

/**
 * The descriptors arrive as an argument rather than being derived here, because
 * only the caller knows whether the report came from a file or from an audit.
 */
/**
 * npm states no time in its report, and nothing else may be put in its place: a
 * file's modification time says when a file was written, not when the project was
 * audited, and the clock says only when this process ran.
 */
export const NO_AUDIT_TIME = {
  unknown: "npm audit --json states no creation time",
} as const;

export type BuildInputs = {
  /** When the tool observed the project, if it observed anything at all. */
  observedAt: Timestamps["observedAt"];
  /** The clock is injected so that a test can fix time and the model stays pure. */
  now: () => Date;
  /**
   * A context already bound to this report, or null when none was supplied.
   * Binding happens before the build, so the payload cannot carry a context
   * that describes a different report.
   */
  context: Context | null;
  /**
   * Already bound and aligned lifecycle evidence, null when no artifact was
   * supplied, or an unavailable value when one was supplied and failed. The
   * build does not read anything, so a payload cannot depend on a file that
   * changed after this decision.
   */
  lifecycle: LifecycleEvidence | null;
  /**
   * Already bound, aligned, and reviewed exception evidence, null when no
   * artifact was supplied, or unavailable when one was supplied and failed.
   * The build reads nothing, so the payload cannot depend on a file that
   * changed after this decision.
   */
  exceptions: ExceptionEvidence | null;
  /**
   * Already bound verification evidence, null when no artifact was supplied, or
   * unavailable when one was supplied and failed. The build reads nothing.
   */
  verification?: VerificationEvidence | null;
  /**
   * Already acquired comparison evidence, null when no previous report was
   * supplied, or unavailable when a supplied report could not be read.
   */
  comparison?: ComparisonEvidence | null;
  /**
   * Outcomes derived by the host from comparison, verification, and exception
   * evidence. Empty when no such evidence was supplied.
   */
  outcomes?: readonly OutcomeEntry[];
  /**
   * Already bound and aligned resolved-tree evidence, null when no artifact was
   * supplied, or unavailable when one was supplied and failed. The build reads
   * nothing.
   */
  resolvedTree?: ResolvedTreeEvidence | null;
};

export const buildPayload = (
  report: AuditReport,
  sources: readonly SourceDescriptor[],
  inputs: BuildInputs = {
    observedAt: { unknown: "nothing was observed" },
    now: () => new Date(),
    context: null,
    lifecycle: null,
    exceptions: null,
    verification: null,
    comparison: null,
    outcomes: [],
    resolvedTree: null,
  },
): Payload => {
  const findings = Object.entries(report.vulnerabilities)
    .map(([id, vulnerability]) => toFinding(id, vulnerability))
    .sort(byUrgency);

  return {
    schemaVersion: PAYLOAD_SCHEMA_VERSION,
    sources: [...sources],
    context: inputs.context,
    lifecycle: inputs.lifecycle,
    exceptions: inputs.exceptions,
    verification: inputs.verification ?? null,
    comparison: inputs.comparison ?? null,
    outcomes: [...(inputs.outcomes ?? [])],
    resolvedTree: inputs.resolvedTree ?? null,
    timestamps: {
      /**
       * The context artifact is the thing whose job is to say when the audit
       * finished, so its answer, or its reason for having none, is the answer
       * here. With no context there is nothing but npm's silence.
       */
      auditTime:
        inputs.context === null ? NO_AUDIT_TIME : inputs.context.auditTime,
      observedAt: inputs.observedAt,
      builtAt: inputs.now().toISOString(),
    },
    metadata: report.metadata,
    findings,
    graph: buildGraph(report),
  };
};
