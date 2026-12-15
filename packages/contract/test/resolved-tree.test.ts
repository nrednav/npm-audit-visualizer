import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  candidateOverridesForFinding,
  decodeResolvedTree,
  indexResolvedTree,
  RESOLVED_TREE_SCHEMA_VERSION,
  type ResolvedTreeArtifact,
  ResolvedTreeArtifactSchema,
} from "../src/resolved-tree.js";

const reference = JSON.parse(
  readFileSync(
    new URL(
      "./fixtures/resolved-tree-reference-fixtures.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { fixtures: Record<string, unknown> };

const fixture = (name: string): ResolvedTreeArtifact =>
  ResolvedTreeArtifactSchema.parse(reference.fixtures[name]);

const finding = (name: string, range: string, version = "2.2.0") => ({
  id: name,
  name,
  range,
  remediation: { target: { version } },
});

const alignment = (instances: string[], outsideRange: string[] = []) => ({
  state: "aligned" as const,
  instances,
  outsideRange,
});

describe("resolved-tree artifact", () => {
  it("decodes every reference fixture", () => {
    for (const name of [
      "nested-workspace",
      "peer",
      "optional",
      "development",
      "duplicate-version",
      "missing",
      "extraneous",
      "invalid",
    ]) {
      expect(decodeResolvedTree(reference.fixtures[name]).success).toBe(true);
    }
  });

  it("keeps dependency types, workspace context, flags, and problems", () => {
    expect(fixture("peer").edges[1]?.type).toBe("peer");
    expect(fixture("optional").edges[0]?.type).toBe("optional");
    expect(fixture("development").edges[0]?.type).toBe("dev");
    const workspace = fixture("nested-workspace");
    expect(
      workspace.instances.filter((instance) => instance.workspace),
    ).toHaveLength(2);
    expect(fixture("missing").instances[1]?.flags.missing).toBe(true);
    expect(fixture("missing").problems).toHaveLength(1);
    expect(fixture("extraneous").instances[0]?.flags.extraneous).toBe(true);
    expect(fixture("invalid").instances[0]?.flags.invalid).toBe(true);
  });

  it("refuses an unsupported version before shape", () => {
    const decoded = decodeResolvedTree({
      ...fixture("duplicate-version"),
      schemaVersion: RESOLVED_TREE_SCHEMA_VERSION + 1,
    });
    expect(decoded).toEqual({
      success: false,
      error: {
        kind: "version",
        received: RESOLVED_TREE_SCHEMA_VERSION + 1,
        supported: RESOLVED_TREE_SCHEMA_VERSION,
      },
    });
  });

  it("refuses an edge whose endpoint is not a named instance", () => {
    const broken = {
      ...fixture("peer"),
      edges: [{ parent: "root", child: "ghost", type: "prod" }],
    };
    const decoded = decodeResolvedTree(broken);
    expect(decoded.success).toBe(false);
  });

  it("refuses duplicate instance ids and duplicate edges", () => {
    const tree = fixture("peer");
    expect(
      decodeResolvedTree({
        ...tree,
        instances: [tree.instances[0], tree.instances[0]],
      }).success,
    ).toBe(false);
    expect(
      decodeResolvedTree({
        ...tree,
        edges: [tree.edges[0], tree.edges[0]],
      }).success,
    ).toBe(false);
  });
});

describe("candidate override scopes", () => {
  it("keeps a parent-scoped candidate off the other parent", () => {
    const tree = fixture("duplicate-version");
    const index = indexResolvedTree(tree);
    const result = candidateOverridesForFinding(
      tree,
      index,
      finding("left-pad", "<2.0.0", "2.2.0"),
      alignment(
        ["node_modules/app-a/node_modules/left-pad"],
        ["node_modules/app-b/node_modules/left-pad"],
      ),
    );

    const parent = result.candidates.find(
      (candidate) => candidate.kind === "parent-scoped",
    );
    expect(parent?.parentName).toBe("app-a");
    expect(parent?.affectedInstances).toEqual([
      "node_modules/app-a/node_modules/left-pad",
    ]);
    expect(parent?.untouchedSamePackage).toEqual([
      "node_modules/app-b/node_modules/left-pad",
    ]);
  });

  it("offers a global candidate whose impact includes both parents", () => {
    const tree = fixture("duplicate-version");
    const index = indexResolvedTree(tree);
    const result = candidateOverridesForFinding(
      tree,
      index,
      finding("left-pad", "<2.0.0"),
      alignment(
        ["node_modules/app-a/node_modules/left-pad"],
        ["node_modules/app-b/node_modules/left-pad"],
      ),
    );
    const global = result.candidates.find(
      (candidate) => candidate.kind === "global",
    );
    expect(global?.affectedInstances).toEqual([
      "node_modules/app-a/node_modules/left-pad",
      "node_modules/app-b/node_modules/left-pad",
    ]);
    expect(global?.directConsumers).toEqual([
      "node_modules/app-a",
      "node_modules/app-b",
    ]);
  });

  it("derives a deeply nested candidate from a longer chain", () => {
    const tree = fixture("nested-workspace");
    const index = indexResolvedTree(tree);
    const result = candidateOverridesForFinding(
      tree,
      index,
      finding("deep-lib", "<1.0.0", "1.0.0"),
      alignment([
        "packages/beta/node_modules/nested-parent/node_modules/deep-lib",
      ]),
    );
    const nested = result.candidates.find(
      (candidate) => candidate.kind === "deeply-nested",
    );
    expect(nested?.ancestorChain).toEqual(["beta-workspace", "nested-parent"]);
    expect(nested?.affectedInstances).toEqual([
      "packages/beta/node_modules/nested-parent/node_modules/deep-lib",
    ]);
  });

  it("keeps a version-conditional candidate to the aligned instances", () => {
    const tree = fixture("duplicate-version");
    const index = indexResolvedTree(tree);
    const result = candidateOverridesForFinding(
      tree,
      index,
      finding("left-pad", "<2.0.0"),
      alignment(
        ["node_modules/app-a/node_modules/left-pad"],
        ["node_modules/app-b/node_modules/left-pad"],
      ),
    );
    const version = result.candidates.find(
      (candidate) => candidate.kind === "version-conditional",
    );
    expect(version?.range).toBe("<2.0.0");
    expect(version?.affectedInstances).toEqual([
      "node_modules/app-a/node_modules/left-pad",
    ]);
    expect(version?.untouchedSamePackage).toEqual([
      "node_modules/app-b/node_modules/left-pad",
    ]);
  });

  it("returns no candidate for a finding that is not aligned", () => {
    const tree = fixture("duplicate-version");
    const index = indexResolvedTree(tree);
    const result = candidateOverridesForFinding(
      tree,
      index,
      finding("left-pad", "<2.0.0"),
      {
        state: "ambiguous",
        candidates: ["node_modules/app-a/node_modules/left-pad"],
        reason: "version-unknown",
      },
    );
    expect(result.candidates).toEqual([]);
  });

  it("reports multiple parents rather than collapsing to one global choice", () => {
    const tree = fixture("duplicate-version");
    const index = indexResolvedTree(tree);
    const result = candidateOverridesForFinding(
      tree,
      index,
      finding("left-pad", "<2.0.0"),
      alignment([
        "node_modules/app-a/node_modules/left-pad",
        "node_modules/app-b/node_modules/left-pad",
      ]),
    );
    const parents = result.candidates.filter(
      (candidate) => candidate.kind === "parent-scoped",
    );
    expect(parents.map((candidate) => candidate.parentName)).toEqual([
      "app-a",
      "app-b",
    ]);
  });
});
