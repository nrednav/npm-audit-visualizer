import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  RESOLVED_TREE_SCHEMA_VERSION,
  type ResolvedTreeArtifact,
  ResolvedTreeArtifactSchema,
} from "@npm-audit-visualizer/contract";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireResolvedTree,
  alignResolvedTree,
  bindResolvedTree,
  readResolvedTreeArtifact,
} from "../../src/report/resolved-tree.js";

const DIGEST = "sha256:" + "a".repeat(64);

const reference = JSON.parse(
  readFileSync(
    new URL(
      "../../../contract/test/fixtures/resolved-tree-reference-fixtures.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { fixtures: Record<string, unknown> };

const fixture = (name: string): ResolvedTreeArtifact =>
  ResolvedTreeArtifactSchema.parse(reference.fixtures[name]);

const finding = (
  id: string,
  name: string,
  range: string,
): { id: string; name: string; range: string } => ({ id, name, range });

describe("alignResolvedTree", () => {
  it("aligns a finding to matching instances and names the outside-range ones", () => {
    const aligned = alignResolvedTree(
      [finding("F1", "left-pad", "<2.0.0")],
      fixture("duplicate-version"),
    );

    expect(aligned.findings.F1).toEqual({
      state: "aligned",
      instances: ["node_modules/app-a/node_modules/left-pad"],
      outsideRange: ["node_modules/app-b/node_modules/left-pad"],
    });
  });

  it("calls a finding unmatched when the tree has no instance of the name", () => {
    const aligned = alignResolvedTree(
      [finding("F1", "not-installed", "<2.0.0")],
      fixture("duplicate-version"),
    );
    expect(aligned.findings.F1).toEqual({ state: "unmatched" });
  });

  it("calls a finding version-mismatched when instances exist but none is in range", () => {
    const aligned = alignResolvedTree(
      [finding("F1", "left-pad", ">=3.0.0")],
      fixture("duplicate-version"),
    );
    expect(aligned.findings.F1).toEqual({
      state: "version-mismatched",
      instances: [
        "node_modules/app-a/node_modules/left-pad",
        "node_modules/app-b/node_modules/left-pad",
      ],
    });
  });

  it("keeps an unreadable or empty range ambiguous", () => {
    const unreadable = alignResolvedTree(
      [finding("F1", "left-pad", "not a range")],
      fixture("duplicate-version"),
    );
    expect(unreadable.findings.F1).toEqual({
      state: "ambiguous",
      candidates: [
        "node_modules/app-a/node_modules/left-pad",
        "node_modules/app-b/node_modules/left-pad",
      ],
      reason: "range-unreadable",
    });

    const empty = alignResolvedTree(
      [finding("F1", "left-pad", "   ")],
      fixture("duplicate-version"),
    );
    expect(empty.findings.F1).toMatchObject({
      state: "ambiguous",
      reason: "range-empty",
    });
  });

  it("keeps an unknown installed version ambiguous", () => {
    const aligned = alignResolvedTree(
      [finding("F1", "missing-pkg", "^3.0.0")],
      fixture("missing"),
    );
    expect(aligned.findings.F1).toEqual({
      state: "ambiguous",
      candidates: ["node_modules/missing-pkg"],
      reason: "version-unknown",
    });
  });
});

describe("bindResolvedTree", () => {
  it("binds only to the exact report digest", () => {
    const tree = fixture("duplicate-version");
    expect(bindResolvedTree(tree, "tree.json", DIGEST).ok).toBe(true);
    const mismatch = bindResolvedTree(
      tree,
      "tree.json",
      "sha256:" + "b".repeat(64),
    );
    expect(mismatch.ok).toBe(false);
    if (mismatch.ok) return;
    expect(mismatch.failure.kind).toBe("digest-mismatch");
  });
});

describe("readResolvedTreeArtifact", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "resolved-tree-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("reports a missing file as missing", async () => {
    const result = await readResolvedTreeArtifact(
      path.join(directory, "absent.json"),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.kind).toBe("missing");
  });

  it("reports invalid JSON as not-json", async () => {
    const file = path.join(directory, "tree.json");
    await writeFile(file, "{ nope");
    const result = await readResolvedTreeArtifact(file);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.kind).toBe("not-json");
  });

  it("reports a non-tree object as not-a-resolved-tree", async () => {
    const file = path.join(directory, "tree.json");
    await writeFile(
      file,
      JSON.stringify({ schemaVersion: RESOLVED_TREE_SCHEMA_VERSION }),
    );
    const result = await readResolvedTreeArtifact(file);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.kind).toBe("not-a-resolved-tree");
  });

  it("reports an unsupported schema version explicitly", async () => {
    const file = path.join(directory, "tree.json");
    await writeFile(
      file,
      JSON.stringify({
        ...fixture("duplicate-version"),
        schemaVersion: RESOLVED_TREE_SCHEMA_VERSION + 1,
      }),
    );
    const result = await readResolvedTreeArtifact(file);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.kind).toBe("unsupported-version");
  });

  it("returns null evidence when no tree was supplied", async () => {
    const outcome = await acquireResolvedTree(
      null,
      [finding("F1", "left-pad", "<2.0.0")],
      DIGEST,
    );
    expect(outcome).toEqual({ evidence: null, warning: null });
  });

  it("returns a named unavailable state when the digest does not match", async () => {
    const file = path.join(directory, "tree.json");
    await writeFile(file, JSON.stringify(fixture("duplicate-version")));
    const outcome = await acquireResolvedTree(
      file,
      [finding("F1", "left-pad", "<2.0.0")],
      "sha256:" + "b".repeat(64),
    );
    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") return;
    expect(outcome.evidence.failure.kind).toBe("digest-mismatch");
    expect(outcome.warning).toContain("Resolved-tree evidence is unavailable.");
  });

  it("returns available evidence with alignment when the file is valid", async () => {
    const file = path.join(directory, "tree.json");
    await writeFile(file, JSON.stringify(fixture("duplicate-version")));
    const outcome = await acquireResolvedTree(
      file,
      [finding("F1", "left-pad", "<2.0.0")],
      DIGEST,
    );
    expect(outcome.warning).toBeNull();
    expect(outcome.evidence?.status).toBe("available");
    if (outcome.evidence?.status !== "available") return;
    expect(outcome.evidence.alignment.findings.F1?.state).toBe("aligned");
  });
});
