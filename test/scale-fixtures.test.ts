import {
  AuditReportSchema,
  decodeResolvedTree,
  indexResolvedTree,
  PayloadSchema,
  ResolvedTreeArtifactSchema,
} from "@npm-audit-visualizer/contract";
import { describe, expect, it } from "vitest";
import { buildPayload } from "../packages/host/src/report/model.js";
import { alignResolvedTree } from "../packages/host/src/report/resolved-tree.js";
import { sourceOfFile } from "../packages/host/src/report/source.js";
import {
  makeDeepTree,
  makeDuplicateVersionTree,
  makeLargeTree,
  makeScaleReport,
  SCALE_REPORT_DIGEST,
} from "./fixtures/scale.js";

const payloadOf = (findings: number, advisoriesPerFinding = 1) => {
  const report = AuditReportSchema.parse(
    makeScaleReport({ findings, advisoriesPerFinding }),
  );

  return PayloadSchema.parse(
    buildPayload(
      report,
      [sourceOfFile("scale-report.json", SCALE_REPORT_DIGEST)],
      {
        observedAt: { unknown: "the fixture was read from a file" },
        now: () => new Date("2026-12-15T06:00:00Z"),
        context: null,
        lifecycle: null,
        exceptions: null,
        verification: null,
        comparison: null,
        outcomes: [],
        resolvedTree: null,
      },
    ),
  );
};

const treeOf = (artifact: unknown) => {
  const decoded = decodeResolvedTree(artifact);

  expect(decoded.success).toBe(true);

  if (!decoded.success) {
    throw new Error("fixture tree did not decode");
  }

  return decoded.tree;
};

describe("scale fixtures cover the stabilization matrix", () => {
  it("builds an empty report with zero findings and an empty graph", () => {
    const payload = payloadOf(0);

    expect(payload.findings).toHaveLength(0);
    expect(payload.graph.nodes).toHaveLength(0);
    expect(payload.metadata.vulnerabilities.total).toBe(0);
  });

  it("builds a single-finding report with one advisory and one graph node", () => {
    const payload = payloadOf(1);

    expect(payload.findings).toHaveLength(1);
    expect(payload.findings[0]?.advisories).toHaveLength(1);
    expect(payload.graph.nodes).toHaveLength(1);
  });

  it("keeps every advisory on a many-advisory finding", () => {
    const payload = payloadOf(1, 24);

    expect(payload.findings[0]?.advisories).toHaveLength(24);
  });

  it("builds a large report with thousands of findings", () => {
    const payload = payloadOf(2000);

    expect(payload.findings).toHaveLength(2000);
    expect(payload.graph.nodes).toHaveLength(2000);
    expect(payload.metadata.vulnerabilities.total).toBe(2000);
  });

  it("builds a deeply nested tree within the contract's path limit", () => {
    const artifact = ResolvedTreeArtifactSchema.parse(makeDeepTree(64));
    const tree = treeOf(artifact);
    const index = indexResolvedTree(tree);
    const alignment = alignResolvedTree(
      [{ id: "deep", name: "a", range: "^1.0.0" }],
      tree,
    );

    expect(index.byName.get("a")?.length).toBe(64);
    expect(alignment.findings.deep).toEqual({
      state: "aligned",
      instances: tree.instances.map((instance) => instance.id).sort(),
      outsideRange: [],
    });
    expect(
      tree.instances.every((instance) => instance.path.length <= 1000),
    ).toBe(true);
  });

  it("builds duplicate package versions and reports aligned and outside-range instances", () => {
    const tree = treeOf(
      ResolvedTreeArtifactSchema.parse(makeDuplicateVersionTree()),
    );
    const alignment = alignResolvedTree(
      [{ id: "shared", name: "shared", range: "^1.0.0" }],
      tree,
    );

    expect(alignment.findings.shared).toEqual({
      state: "aligned",
      instances: ["shared-left"],
      outsideRange: ["shared-right", "shared-root"],
    });
  });

  it("builds a large tree at the 10,000-instance contract limit", () => {
    const artifact = ResolvedTreeArtifactSchema.parse(makeLargeTree(10000));
    const tree = treeOf(artifact);

    expect(tree.instances).toHaveLength(10000);
    expect(tree.edges).toHaveLength(10000);
  });
});
