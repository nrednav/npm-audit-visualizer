import type {
  Advisory,
  AuditReport,
  ReportedVulnerability,
  ResolvedTreeArtifact,
  ResolvedTreeEdge,
} from "@npm-audit-visualizer/contract";

/**
 * Deterministic synthetic inputs for the stabilization scale matrix. These
 * cover empty, single-finding, many-advisory, large-report, deeply nested,
 * duplicate-version, and large-tree cases without committing private reports.
 */
export const SCALE_REPORT_DIGEST = `sha256:${"c".repeat(64)}`;

const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;

const severityCounts = (
  findings: number,
): AuditReport["metadata"]["vulnerabilities"] => {
  const counts = {
    info: 0,
    low: 0,
    moderate: 0,
    high: 0,
    critical: 0,
    total: findings,
  };

  for (let index = 0; index < findings; index += 1) {
    const severity = SEVERITIES[index % SEVERITIES.length] as
      | "info"
      | "low"
      | "moderate"
      | "high"
      | "critical";
    counts[severity] += 1;
  }

  return counts;
};

const advisoryFor = (
  packageName: string,
  findingIndex: number,
  advisoryIndex: number,
  severity: Advisory["severity"],
): Advisory => ({
  name: packageName,
  dependency: packageName,
  title: `Advisory ${advisoryIndex} for ${packageName}`,
  url: `https://example.test/advisories/${findingIndex}/${advisoryIndex}`,
  severity,
  cwe: [`CWE-${(advisoryIndex % 10) + 1}`],
  cvss: {
    score: 5.3,
    vectorString: "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:L",
  },
  range: "^1.0.0",
});

export type ScaleReportOptions = {
  findings: number;
  advisoriesPerFinding?: number;
  fixShape?: "mixed" | "none" | "reported";
};

export const makeScaleReport = (options: ScaleReportOptions): AuditReport => {
  const { findings, advisoriesPerFinding = 1, fixShape = "mixed" } = options;
  const vulnerabilities: Record<string, ReportedVulnerability> = {};

  for (let index = 0; index < findings; index += 1) {
    const name = `pkg-${index}`;
    const severity = SEVERITIES[index % SEVERITIES.length] as
      | "info"
      | "low"
      | "moderate"
      | "high"
      | "critical";
    const via: ReportedVulnerability["via"] = [];

    for (
      let advisoryIndex = 0;
      advisoryIndex < advisoriesPerFinding;
      advisoryIndex += 1
    ) {
      via.push(advisoryFor(name, index, advisoryIndex, severity));
    }

    const fixAvailable =
      fixShape === "none"
        ? false
        : fixShape === "reported"
          ? { name, version: "1.0.1", isSemVerMajor: false }
          : index % 5 === 0
            ? false
            : index % 5 === 1
              ? true
              : index % 5 === 2
                ? { name, version: "1.0.1", isSemVerMajor: false }
                : index % 5 === 3
                  ? { name, version: "2.0.0", isSemVerMajor: true }
                  : undefined;

    vulnerabilities[name] = {
      name,
      severity,
      isDirect: index % 3 !== 0,
      via,
      effects: [],
      range: "^1.0.0",
      nodes: [`node_modules/${name}`],
      ...(fixAvailable === undefined ? {} : { fixAvailable }),
    };
  }

  return {
    auditReportVersion: 2,
    vulnerabilities,
    metadata: {
      vulnerabilities: severityCounts(findings),
      dependencies: {
        prod: findings,
        dev: 0,
        optional: 0,
        peer: 0,
        peerOptional: 0,
        total: findings,
      },
    },
  };
};

const emptyFlags = () => ({
  extraneous: false,
  invalid: false,
  missing: false,
});

const tree = (
  instances: ResolvedTreeArtifact["instances"],
  edges: ResolvedTreeEdge[],
  rootName: string,
): ResolvedTreeArtifact => ({
  schemaVersion: 1,
  kind: "resolved-tree",
  producer: { name: "scale-fixture-generator", version: "1.0.0" },
  createdAt: "2026-12-15T06:00:00Z",
  observedAt: "2026-12-15T06:00:01Z",
  reportDigest: SCALE_REPORT_DIGEST,
  root: { id: "root", name: rootName, version: "1.0.0" },
  problems: [],
  instances,
  edges,
});

/**
 * A broad tree that reaches the 10,000-instance contract limit at its maximum.
 * Each instance has one parent edge and one of 500 repeated package names.
 */
export const makeLargeTree = (instances: number): ResolvedTreeArtifact => {
  const items: ResolvedTreeArtifact["instances"] = [];

  for (let index = 0; index < instances; index += 1) {
    const name = `pkg-${index % 500}`;
    const id = `n${index}`;

    items.push({
      id,
      name,
      version: `1.${index % 3}.0`,
      path: `node_modules/${name}/instance-${index}`,
      resolved: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`,
      workspace: false,
      flags: emptyFlags(),
    });
  }

  const edges: ResolvedTreeEdge[] = [];

  if (instances > 0) {
    edges.push({ parent: "root", child: "n0", type: "prod" });

    for (let index = 1; index < instances; index += 1) {
      edges.push({
        parent: `n${Math.floor((index - 1) / 4)}`,
        child: `n${index}`,
        type: "prod",
      });
    }
  }

  return tree(items, edges, "large-tree-scale");
};

/**
 * A linear chain for the deepest path the contract's 1,000-key logical path
 * field accepts. The package name is repeated to keep the path short.
 */
export const makeDeepTree = (depth: number): ResolvedTreeArtifact => {
  const pathFor = (level: number): string =>
    Array.from({ length: level + 1 }, () => "node_modules/a").join("/");
  const items: ResolvedTreeArtifact["instances"] = [];
  const edges: ResolvedTreeEdge[] = [];

  for (let level = 0; level < depth; level += 1) {
    items.push({
      id: `depth-${level}`,
      name: "a",
      version: "1.0.0",
      path: pathFor(level),
      resolved: "https://registry.npmjs.org/a/-/a-1.0.0.tgz",
      workspace: false,
      flags: emptyFlags(),
    });

    edges.push({
      parent: level === 0 ? "root" : `depth-${level - 1}`,
      child: `depth-${level}`,
      type: "prod",
    });
  }

  return tree(items, edges, "deep-tree-scale");
};

/**
 * Duplicate package versions at the root, under a left parent, and under a
 * right parent, so alignment can match one instance and name the others.
 */
export const makeDuplicateVersionTree = (): ResolvedTreeArtifact => {
  const items: ResolvedTreeArtifact["instances"] = [
    {
      id: "left",
      name: "workspace-left",
      version: "1.0.0",
      path: "node_modules/workspace-left",
      resolved: { unknown: "a workspace package has no registry tarball" },
      workspace: true,
      flags: emptyFlags(),
    },
    {
      id: "right",
      name: "workspace-right",
      version: "1.0.0",
      path: "node_modules/workspace-right",
      resolved: { unknown: "a workspace package has no registry tarball" },
      workspace: true,
      flags: emptyFlags(),
    },
    {
      id: "shared-root",
      name: "shared",
      version: "3.0.0",
      path: "node_modules/shared",
      resolved: "https://registry.npmjs.org/shared/-/shared-3.0.0.tgz",
      workspace: false,
      flags: emptyFlags(),
    },
    {
      id: "shared-left",
      name: "shared",
      version: "1.2.0",
      path: "node_modules/workspace-left/node_modules/shared",
      resolved: "https://registry.npmjs.org/shared/-/shared-1.2.0.tgz",
      workspace: false,
      flags: emptyFlags(),
    },
    {
      id: "shared-right",
      name: "shared",
      version: "2.1.0",
      path: "node_modules/workspace-right/node_modules/shared",
      resolved: "https://registry.npmjs.org/shared/-/shared-2.1.0.tgz",
      workspace: false,
      flags: emptyFlags(),
    },
  ];

  const edges: ResolvedTreeEdge[] = [
    { parent: "root", child: "left", type: "prod" },
    { parent: "root", child: "right", type: "prod" },
    { parent: "root", child: "shared-root", type: "prod" },
    { parent: "left", child: "shared-left", type: "prod" },
    { parent: "right", child: "shared-right", type: "prod" },
  ];

  return tree(items, edges, "duplicate-version-scale");
};
