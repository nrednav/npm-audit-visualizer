import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CONTEXT_SCHEMA_VERSION,
  type Context,
} from "@npm-audit-visualizer/contract";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bindContext,
  describeContextBindFailure,
  describeContextReadFailure,
  readContext,
} from "../../src/report/context.js";

const DIGEST = "sha256:" + "3".repeat(64);

let workspace: string;

beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), "nav-context-"));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

const contextFor = (reportDigest: string): Context => ({
  schemaVersion: CONTEXT_SCHEMA_VERSION,
  reportDigest,
  producer: { name: "audit-context-writer", version: "0.3.0" },
  createdAt: { unknown: "the producer states no creation time" },
  auditTime: "2026-11-27T00:05:00Z",
  dependencyScope: "production",
  severityThreshold: "high",
  npmVersion: "11.21.3",
  nodeVersion: { unknown: "the producer states no Node version" },
  projectLabel: "checkout-service",
});

const write = async (name: string, body: string): Promise<string> => {
  const filePath = path.join(workspace, name);

  await writeFile(filePath, body, "utf8");

  return filePath;
};

describe("readContext", () => {
  it("accepts a context a producer wrote", async () => {
    const filePath = await write(
      "context.json",
      JSON.stringify(contextFor(DIGEST)),
    );
    const result = await readContext(filePath);

    expect(result.ok).toBe(true);
    expect(result.ok && result.context.projectLabel).toBe("checkout-service");
  });

  it("reports a missing file as missing, and says how one arrives", async () => {
    const result = await readContext(path.join(workspace, "absent.json"));

    expect(result.ok).toBe(false);

    if (result.ok) return;

    expect(result.failure.kind).toBe("missing");
    expect(describeContextReadFailure(result.failure)).toContain("--context");
    // The report's own hint would send the reader to npm audit, which does not
    // write a context.
    expect(describeContextReadFailure(result.failure)).not.toContain(
      "npm audit --json >",
    );
  });

  it("separates unreadable JSON from an unreadable context", async () => {
    const notJson = await readContext(await write("broken.json", "{ nope"));

    expect(notJson.ok ? undefined : notJson.failure.kind).toBe("not-json");

    const notContext = await readContext(
      await write("other.json", JSON.stringify({ schemaVersion: 1 })),
    );

    expect(notContext.ok ? undefined : notContext.failure.kind).toBe(
      "not-a-context",
    );
  });

  it("refuses a later version rather than reading what it recognises", async () => {
    const filePath = await write(
      "later.json",
      JSON.stringify({
        ...contextFor(DIGEST),
        schemaVersion: CONTEXT_SCHEMA_VERSION + 1,
      }),
    );
    const result = await readContext(filePath);

    expect(result.ok).toBe(false);

    if (result.ok) return;

    expect(result.failure.kind).toBe("unsupported-version");

    const sentence = describeContextReadFailure(result.failure);

    expect(sentence).toContain(String(CONTEXT_SCHEMA_VERSION + 1));
    expect(sentence).toContain(String(CONTEXT_SCHEMA_VERSION));
  });

  it("names the fields it could not read", async () => {
    const filePath = await write(
      "shape.json",
      JSON.stringify({
        schemaVersion: CONTEXT_SCHEMA_VERSION,
        reportDigest: DIGEST,
      }),
    );
    const result = await readContext(filePath);

    expect(result.ok).toBe(false);

    if (result.ok) return;

    expect(result.failure.kind).toBe("not-a-context");
    expect(
      result.failure.kind === "not-a-context" ? result.failure.paths : [],
    ).toContain("auditTime");
  });

  it("gives each context failure kind its own sentence", async () => {
    const sentences = new Set<string>();
    const bodies = [
      JSON.stringify({ schemaVersion: 9 }),
      JSON.stringify({ schemaVersion: 1 }),
      "{ broken",
    ];

    for (const [index, body] of bodies.entries()) {
      const filePath = await write("case-" + index + ".json", body);
      const result = await readContext(filePath);

      if (!result.ok) {
        sentences.add(describeContextReadFailure(result.failure));
      }
    }

    sentences.add(
      describeContextReadFailure({
        kind: "missing",
        source: path.join(workspace, "absent.json"),
      }),
    );

    expect(sentences.size).toBe(4);
  });
});

describe("bindContext", () => {
  it("admits a context whose stated digest is this report's", () => {
    expect(bindContext(contextFor(DIGEST), "context.json", DIGEST).ok).toBe(
      true,
    );
  });

  it("refuses a context about another report, naming both digests in full", () => {
    const other = "sha256:" + "4".repeat(64);
    const bound = bindContext(contextFor(other), "context.json", DIGEST);

    expect(bound.ok).toBe(false);

    if (bound.ok) return;

    expect(bound.failure.kind).toBe("digest-mismatch");

    const sentence = describeContextBindFailure(bound.failure);

    expect(sentence).toContain(other);
    expect(sentence).toContain(DIGEST);
  });
});
