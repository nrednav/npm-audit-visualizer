import { z } from "zod";
import { isUnknown, unknownable } from "./evidence.js";
import { DigestSchema, isSafeLabel, ProducerSchema } from "./source.js";
import { TimestampSchema } from "./time.js";

/**
 * The resolved tree is a second map of the project, produced by npm ls from
 * the installed filesystem. It is not the audit-derived graph: the audit graph
 * carries only the packages npm reported, while this tree carries the package
 * instances the toolchain resolved. The two are kept separate because treating
 * one as the other would turn a map of the audit into a claim about the
 * installed project.
 */
export const RESOLVED_TREE_SCHEMA_VERSION = 1;

export const RESOLVED_TREE_KIND = "resolved-tree";

export const RESOLVED_TREE_LIMITS = {
  bytes: 8_388_608,
  instances: 10_000,
  edges: 20_000,
  problems: 1_000,
  text: 1_000,
  shortText: 400,
  label: 120,
  detail: 400,
} as const;

export const DEPENDENCY_TYPES = [
  "prod",
  "dev",
  "optional",
  "peer",
  "peerOptional",
] as const;

export const DependencyTypeSchema = z.enum(DEPENDENCY_TYPES);
export type DependencyType = z.infer<typeof DependencyTypeSchema>;

export const InstanceFlagsSchema = z.object({
  extraneous: z.boolean(),
  invalid: z.boolean(),
  missing: z.boolean(),
});
export type InstanceFlags = z.infer<typeof InstanceFlagsSchema>;

export const ResolvedTreeRootSchema = z.object({
  id: z.string().min(1).max(400),
  name: unknownable(z.string().min(1).max(214)),
  version: unknownable(z.string().min(1).max(64)),
});
export type ResolvedTreeRoot = z.infer<typeof ResolvedTreeRootSchema>;

export const ResolvedTreeInstanceSchema = z.object({
  /** Stable identity of this installed occurrence, normally its node_modules path. */
  id: z.string().min(1).max(400),
  name: z.string().min(1).max(214),
  version: unknownable(z.string().min(1).max(64)),
  /** The logical location in the resolved tree, never a machine absolute path. */
  path: z.string().min(1).max(RESOLVED_TREE_LIMITS.text),
  /** Where the package was fetched from, or a reason it was not stated. */
  resolved: unknownable(z.string().min(1).max(RESOLVED_TREE_LIMITS.text)),
  /** A workspace package is part of the project rather than an installed dependency. */
  workspace: z.boolean(),
  flags: InstanceFlagsSchema,
});
export type ResolvedTreeInstance = z.infer<typeof ResolvedTreeInstanceSchema>;

export const ResolvedTreeEdgeSchema = z.object({
  parent: z.string().min(1).max(400),
  child: z.string().min(1).max(400),
  type: DependencyTypeSchema,
});
export type ResolvedTreeEdge = z.infer<typeof ResolvedTreeEdgeSchema>;

export const ResolvedTreeArtifactSchema = z
  .object({
    schemaVersion: z.literal(RESOLVED_TREE_SCHEMA_VERSION),
    kind: z.literal(RESOLVED_TREE_KIND),
    producer: ProducerSchema,
    createdAt: unknownable(TimestampSchema),
    observedAt: unknownable(TimestampSchema),
    /**
     * The exact audit bytes this tree was collected for. A package name is not
     * a project identity, so the link is a digest and a mismatch is refused.
     */
    reportDigest: DigestSchema,
    root: ResolvedTreeRootSchema,
    problems: z
      .array(z.string().min(1).max(RESOLVED_TREE_LIMITS.text))
      .max(RESOLVED_TREE_LIMITS.problems),
    instances: z
      .array(ResolvedTreeInstanceSchema)
      .max(RESOLVED_TREE_LIMITS.instances),
    edges: z.array(ResolvedTreeEdgeSchema).max(RESOLVED_TREE_LIMITS.edges),
  })
  .superRefine((artifact, context) => {
    const ids = new Set<string>();

    for (const instance of artifact.instances) {
      if (instance.id === artifact.root.id || ids.has(instance.id)) {
        context.addIssue({
          code: "custom",
          message:
            "every instance id names one instance and is not the root id",
          path: ["instances"],
        });
      }
      ids.add(instance.id);
    }

    const known = new Set<string>([artifact.root.id, ...ids]);
    const edgeKeys = new Set<string>();

    for (const edge of artifact.edges) {
      if (!known.has(edge.parent) || !known.has(edge.child)) {
        context.addIssue({
          code: "custom",
          message: "every edge connects the root or a named instance",
          path: ["edges"],
        });
      }

      if (edge.parent === edge.child) {
        context.addIssue({
          code: "custom",
          message: "an edge cannot connect an instance to itself",
          path: ["edges"],
        });
      }

      const key = `${edge.parent}\u0000${edge.child}\u0000${edge.type}`;
      if (edgeKeys.has(key)) {
        context.addIssue({
          code: "custom",
          message: "each parent-child dependency type is stated once",
          path: ["edges"],
        });
      }
      edgeKeys.add(key);
    }
  });

export type ResolvedTreeArtifact = z.infer<typeof ResolvedTreeArtifactSchema>;

export type ResolvedTreeDecodeFailure =
  | {
      kind: "version";
      received: unknown;
      supported: typeof RESOLVED_TREE_SCHEMA_VERSION;
    }
  | { kind: "shape"; paths: string[] };

export type ResolvedTreeDecodeResult =
  | { success: true; tree: ResolvedTreeArtifact }
  | { success: false; error: ResolvedTreeDecodeFailure };

const MAX_REPORTED_PATHS = 3;

const statedVersion = (input: object): unknown =>
  "schemaVersion" in input ? input.schemaVersion : undefined;

export const decodeResolvedTree = (
  input: unknown,
): ResolvedTreeDecodeResult => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { success: false, error: { kind: "shape", paths: ["(root)"] } };
  }

  const received = statedVersion(input);

  if (received !== RESOLVED_TREE_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        kind: "version",
        received,
        supported: RESOLVED_TREE_SCHEMA_VERSION,
      },
    };
  }

  const parsed = ResolvedTreeArtifactSchema.safeParse(input);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        kind: "shape",
        paths: parsed.error.issues
          .slice(0, MAX_REPORTED_PATHS)
          .map((issue) => issue.path.map(String).join(".") || "(root)"),
      },
    };
  }

  return { success: true, tree: parsed.data };
};

export const RESOLVED_TREE_ALIGNMENT_STATES = [
  "aligned",
  "unmatched",
  "ambiguous",
  "version-mismatched",
] as const;

export const ResolvedTreeAlignmentStateSchema = z.enum(
  RESOLVED_TREE_ALIGNMENT_STATES,
);
export type ResolvedTreeAlignmentState = z.infer<
  typeof ResolvedTreeAlignmentStateSchema
>;

export const ALIGNMENT_AMBIGUITY_REASONS = [
  "range-empty",
  "range-unreadable",
  "version-unknown",
] as const;

export const AlignmentAmbiguityReasonSchema = z.enum(
  ALIGNMENT_AMBIGUITY_REASONS,
);
export type AlignmentAmbiguityReason = z.infer<
  typeof AlignmentAmbiguityReasonSchema
>;

/**
 * One finding's alignment to installed instances. The finding is a package-level
 * claim, so several instances can be aligned. An instance outside the
 * vulnerable range stays named as outside rather than silently dropped.
 */
export const FindingTreeAlignmentSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("aligned"),
    instances: z.array(z.string().min(1)).min(1),
    outsideRange: z.array(z.string().min(1)),
  }),
  z.object({
    state: z.literal("ambiguous"),
    candidates: z.array(z.string().min(1)).min(1),
    reason: AlignmentAmbiguityReasonSchema,
  }),
  z.object({
    state: z.literal("version-mismatched"),
    instances: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    state: z.literal("unmatched"),
  }),
]);
export type FindingTreeAlignment = z.infer<typeof FindingTreeAlignmentSchema>;

export const ResolvedTreeAlignmentSchema = z.object({
  findings: z.record(z.string().min(1), FindingTreeAlignmentSchema),
});
export type ResolvedTreeAlignment = z.infer<typeof ResolvedTreeAlignmentSchema>;

export const RESOLVED_TREE_FAILURE_KINDS = [
  "missing",
  "unreadable",
  "not-json",
  "not-a-resolved-tree",
  "unsupported-version",
  "digest-mismatch",
] as const;

export const ResolvedTreeFailureKindSchema = z.enum(
  RESOLVED_TREE_FAILURE_KINDS,
);
export type ResolvedTreeFailureKind = z.infer<
  typeof ResolvedTreeFailureKindSchema
>;

export const ResolvedTreeFailureSchema = z.object({
  kind: ResolvedTreeFailureKindSchema,
  detail: z.string().min(1).max(RESOLVED_TREE_LIMITS.detail),
});
export type ResolvedTreeFailure = z.infer<typeof ResolvedTreeFailureSchema>;

export const ResolvedTreeAvailableSchema = z.object({
  status: z.literal("available"),
  artifact: ResolvedTreeArtifactSchema,
  alignment: ResolvedTreeAlignmentSchema,
});
export type ResolvedTreeAvailable = z.infer<typeof ResolvedTreeAvailableSchema>;

export const ResolvedTreeUnavailableSchema = z.object({
  status: z.literal("unavailable"),
  artifactLabel: z.string().refine(isSafeLabel, {
    message: "a resolved-tree artifact label must not be a path",
  }),
  failure: ResolvedTreeFailureSchema,
});
export type ResolvedTreeUnavailable = z.infer<
  typeof ResolvedTreeUnavailableSchema
>;

export const ResolvedTreeEvidenceSchema = z.discriminatedUnion("status", [
  ResolvedTreeAvailableSchema,
  ResolvedTreeUnavailableSchema,
]);
export type ResolvedTreeEvidence = z.infer<typeof ResolvedTreeEvidenceSchema>;

/**
 * Derived view model: structural candidate override scopes for one aligned
 * finding. Nothing here recommends an override. Each candidate names the
 * instances its scope would touch and the same-package instances it would
 * leave untouched, so a reader can compare blast radius.
 */
export type OverrideScopeKind =
  | "global"
  | "parent-scoped"
  | "deeply-nested"
  | "version-conditional";

export type OverrideCandidate = {
  id: string;
  kind: OverrideScopeKind;
  packageName: string;
  targetVersion: string | { unknown: string };
  parentName?: string;
  ancestorChain?: string[];
  range?: string;
  affectedInstances: string[];
  affectedSubtree: string[];
  directConsumers: string[];
  sharedConsumers: string[];
  untouchedSamePackage: string[];
  unresolvedInstances: string[];
};

export type OverrideCandidateResult = {
  candidates: OverrideCandidate[];
  omitted: {
    parentScoped: number;
    deeplyNested: number;
    versionConditional: number;
  };
};

export type ResolvedTreeIndex = {
  byId: Map<string, ResolvedTreeInstance>;
  byName: Map<string, ResolvedTreeInstance[]>;
  children: Map<string, string[]>;
  parents: Map<string, string[]>;
  rootName: string | null;
};

export const indexResolvedTree = (
  artifact: ResolvedTreeArtifact,
): ResolvedTreeIndex => {
  const byId = new Map<string, ResolvedTreeInstance>();
  const byName = new Map<string, ResolvedTreeInstance[]>();
  const children = new Map<string, string[]>();
  const parents = new Map<string, string[]>();

  for (const instance of artifact.instances) {
    byId.set(instance.id, instance);
    const named = byName.get(instance.name);
    if (named === undefined) {
      byName.set(instance.name, [instance]);
    } else {
      named.push(instance);
    }
  }

  const addOnce = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list === undefined) {
      map.set(key, [value]);
    } else if (!list.includes(value)) {
      list.push(value);
    }
  };

  for (const edge of artifact.edges) {
    addOnce(children, edge.parent, edge.child);
    addOnce(parents, edge.child, edge.parent);
  }

  return {
    byId,
    byName,
    children,
    parents,
    rootName: isUnknown(artifact.root.name) ? null : artifact.root.name,
  };
};

const uniqueSorted = (values: Iterable<string>): string[] =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));

const nodeName = (
  index: ResolvedTreeIndex,
  rootId: string,
  id: string,
): string => {
  if (id === rootId) {
    return index.rootName ?? "project root";
  }
  return index.byId.get(id)?.name ?? id;
};

const subtreeOf = (
  index: ResolvedTreeIndex,
  roots: Iterable<string>,
): string[] => {
  const seen = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    for (const child of index.children.get(current) ?? []) {
      stack.push(child);
    }
  }
  return uniqueSorted(seen);
};

const ancestorsOf = (
  index: ResolvedTreeIndex,
  rootId: string,
  ids: Iterable<string>,
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const seen = new Set<string>();
    const stack = [...(index.parents.get(id) ?? [])];
    while (stack.length > 0) {
      const parent = stack.pop();
      if (parent === undefined || parent === rootId || seen.has(parent))
        continue;
      seen.add(parent);
      counts.set(parent, (counts.get(parent) ?? 0) + 1);
      for (const up of index.parents.get(parent) ?? []) {
        stack.push(up);
      }
    }
  }
  return counts;
};

/**
 * The shortest ancestor-name chain from the root child down to this instance's
 * parent. It is a deterministic presentation aid for a deeply nested candidate,
 * not a claim that npm resolves overrides by this path alone.
 */
const buildChainReader = (
  index: ResolvedTreeIndex,
  rootId: string,
): ((instanceId: string) => string[]) => {
  const previous = new Map<string, string | null>();
  const queue: string[] = [rootId];
  previous.set(rootId, null);

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    if (current === undefined) continue;
    for (const child of index.children.get(current) ?? []) {
      if (previous.has(child)) continue;
      previous.set(child, current);
      queue.push(child);
    }
  }

  const cache = new Map<string, string[]>();

  return (instanceId) => {
    const cached = cache.get(instanceId);
    if (cached !== undefined) {
      return cached;
    }

    const chain: string[] = [];
    let cursor = previous.get(instanceId) ?? null;
    while (cursor !== null && cursor !== rootId) {
      chain.push(nodeName(index, rootId, cursor));
      cursor = previous.get(cursor) ?? null;
    }
    chain.reverse();
    cache.set(instanceId, chain);
    return chain;
  };
};

const targetOf = (finding: TreeFindingInput): string | { unknown: string } => {
  const target = finding.remediation.target;
  if (target === null || target.version.trim() === "") {
    return {
      unknown: "the audit report states no target version for this finding",
    };
  }
  return target.version;
};

const sameNameUnknownVersions = (
  index: ResolvedTreeIndex,
  name: string,
): string[] =>
  (index.byName.get(name) ?? [])
    .filter((instance) => isUnknown(instance.version))
    .map((instance) => instance.id);

const candidateBase = (
  index: ResolvedTreeIndex,
  rootId: string,
  packageName: string,
  affectedInstances: string[],
  finding: TreeFindingInput,
  kind: OverrideScopeKind,
  id: string,
) => {
  const all = index.byName.get(packageName) ?? [];
  const affected = uniqueSorted(affectedInstances);
  const affectedSet = new Set(affected);
  const direct = uniqueSorted(
    affected.flatMap((id) => index.parents.get(id) ?? []),
  );
  const ancestorCounts = ancestorsOf(index, rootId, affected);
  const shared = uniqueSorted(
    [...ancestorCounts.entries()]
      .filter(([, count]) => count >= 2)
      .map(([id]) => id),
  );

  return {
    id,
    kind,
    packageName,
    targetVersion: targetOf(finding),
    affectedInstances: affected,
    affectedSubtree: subtreeOf(index, affected),
    directConsumers: direct,
    sharedConsumers: shared,
    untouchedSamePackage: uniqueSorted(
      all.filter((instance) => !affectedSet.has(instance.id)).map((i) => i.id),
    ),
    unresolvedInstances: uniqueSorted(
      sameNameUnknownVersions(index, packageName).filter(
        (id) => !affectedSet.has(id),
      ),
    ),
  };
};

export type TreeFindingInput = {
  id: string;
  name: string;
  range: string;
  remediation: { target: { version: string } | null };
};

const MAX_PARENT_SCOPED = 4;
const MAX_DEEPLY_NESTED = 2;

export const candidateOverridesForFinding = (
  artifact: ResolvedTreeArtifact,
  index: ResolvedTreeIndex,
  finding: TreeFindingInput,
  alignment: FindingTreeAlignment,
): OverrideCandidateResult => {
  const empty = {
    candidates: [],
    omitted: { parentScoped: 0, deeplyNested: 0, versionConditional: 0 },
  };

  if (alignment.state !== "aligned") {
    return empty;
  }

  const rootId = artifact.root.id;
  const all = index.byName.get(finding.name) ?? [];
  const allIds = all.map((instance) => instance.id);
  const matchedIds = alignment.instances;
  const matched = all.filter((instance) => matchedIds.includes(instance.id));
  const candidates: OverrideCandidate[] = [];

  candidates.push({
    ...candidateBase(
      index,
      rootId,
      finding.name,
      allIds,
      finding,
      "global",
      `global:${finding.name}`,
    ),
  });

  const parentNames = uniqueSorted(
    matched.flatMap((instance) =>
      (index.parents.get(instance.id) ?? [])
        .filter((parent) => parent !== rootId)
        .map((parent) => nodeName(index, rootId, parent)),
    ),
  );
  const parentCandidates = parentNames
    .slice(0, MAX_PARENT_SCOPED)
    .map((parentName) => {
      const affected = all
        .filter((instance) =>
          (index.parents.get(instance.id) ?? []).some(
            (parent) =>
              parent !== rootId &&
              nodeName(index, rootId, parent) === parentName,
          ),
        )
        .map((instance) => instance.id);
      return {
        ...candidateBase(
          index,
          rootId,
          finding.name,
          affected,
          finding,
          "parent-scoped",
          `parent:${finding.name}@${parentName}`,
        ),
        parentName,
      } satisfies OverrideCandidate;
    });
  candidates.push(...parentCandidates);

  const chainOf = buildChainReader(index, rootId);
  const chains = new Map<string, string[]>();
  for (const instance of matched) {
    const chain = chainOf(instance.id);
    if (chain.length >= 2) {
      chains.set(chain.join("\u0000"), chain);
    }
  }
  const chainList = [...chains.values()].sort((a, b) =>
    a.join(">").localeCompare(b.join(">")),
  );
  const nestedCandidates = chainList
    .slice(0, MAX_DEEPLY_NESTED)
    .map((chain) => {
      const affected = all
        .filter((instance) => {
          const instanceChain = chainOf(instance.id);
          return chain.every(
            (name, position) => instanceChain[position] === name,
          );
        })
        .map((instance) => instance.id);
      return {
        ...candidateBase(
          index,
          rootId,
          finding.name,
          affected,
          finding,
          "deeply-nested",
          `nested:${finding.name}@${chain.join(">")}`,
        ),
        ancestorChain: chain,
      } satisfies OverrideCandidate;
    });
  candidates.push(...nestedCandidates);

  const range = finding.range.trim();
  const versionCandidates: OverrideCandidate[] =
    range === ""
      ? []
      : [
          {
            ...candidateBase(
              index,
              rootId,
              finding.name,
              matchedIds,
              finding,
              "version-conditional",
              `version:${finding.name}@${range}`,
            ),
            range,
          },
        ];
  candidates.push(...versionCandidates);

  return {
    candidates,
    omitted: {
      parentScoped: Math.max(0, parentCandidates.length - MAX_PARENT_SCOPED),
      deeplyNested: Math.max(0, nestedCandidates.length - MAX_DEEPLY_NESTED),
      versionConditional: 0,
    },
  };
};
