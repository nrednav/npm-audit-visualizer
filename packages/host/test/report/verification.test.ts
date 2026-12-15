import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  acquireVerification,
  bindVerificationSubject,
  readVerificationArtifact,
  verificationLabelOf,
} from "../../src/report/verification.js";
import {
  artifactOf,
  CURRENT_DIGEST,
  completeChecks,
  PREVIOUS_DIGEST,
  unknown,
} from "../verification-fixtures.js";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const file = async (name: string, content: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "nav-verification-"));
  dirs.push(dir);
  const filePath = join(dir, name);
  await writeFile(filePath, content, "utf8");
  return filePath;
};

const canonical = async (artifact = artifactOf()): Promise<string> =>
  file("verification.json", JSON.stringify(artifact));

describe("verification acquisition", () => {
  it("returns null evidence and no warning when no artifact is supplied", async () => {
    const outcome = await acquireVerification(null, CURRENT_DIGEST, null);

    expect(outcome).toEqual({ evidence: null, warning: null });
  });

  it("admits a report-scoped artifact whose digest matches", async () => {
    const artifact = artifactOf();
    const path = await canonical(artifact);
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(outcome.warning).toBeNull();
    expect(outcome.evidence).toEqual({ status: "available", artifact });
  });

  it("refuses a report-scoped artifact for another report and keeps the directory out", async () => {
    const path = await canonical(
      artifactOf({ subject: { kind: "report", digest: PREVIOUS_DIGEST } }),
    );
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") {
      return;
    }

    expect(outcome.evidence.failure.kind).toBe("digest-mismatch");
    expect(outcome.evidence.failure.detail).toContain(PREVIOUS_DIGEST);
    expect(outcome.evidence.failure.detail).toContain(CURRENT_DIGEST);
    expect(outcome.evidence.artifactLabel).toBe("verification.json");
    expect(outcome.warning).toBe(
      `Verification evidence is unavailable. ${outcome.evidence.failure.detail}`,
    );
    expect(JSON.stringify(outcome)).not.toContain(tmpdir());
  });

  it("admits a comparison-scoped artifact only when both digests match", async () => {
    const artifact = artifactOf({
      subject: {
        kind: "comparison",
        reportDigest: CURRENT_DIGEST,
        previousReportDigest: PREVIOUS_DIGEST,
      },
    });
    const path = await canonical(artifact);

    expect(
      (await acquireVerification(path, CURRENT_DIGEST, PREVIOUS_DIGEST))
        .evidence?.status,
    ).toBe("available");

    for (const previous of [null, CURRENT_DIGEST]) {
      const outcome = await acquireVerification(path, CURRENT_DIGEST, previous);
      expect(outcome.evidence?.status).toBe("unavailable");
      expect(
        outcome.evidence?.status === "unavailable" &&
          outcome.evidence.failure.kind,
      ).toBe("digest-mismatch");
    }
  });

  it("refuses a comparison-scoped match when the previous digest differs", () => {
    const artifact = artifactOf({
      subject: {
        kind: "comparison",
        reportDigest: CURRENT_DIGEST,
        previousReportDigest: PREVIOUS_DIGEST,
      },
    });
    const bound = bindVerificationSubject(
      artifact,
      "/tmp/verification.json",
      CURRENT_DIGEST,
      `sha256:${"c".repeat(64)}`,
    );

    expect(bound.ok).toBe(false);
    expect(bound.ok ? undefined : bound.failure.scope).toBe("comparison");
  });

  it("names a missing artifact without blocking the caller", async () => {
    const missing = join(tmpdir(), "nav-absent-verification.json");
    const outcome = await acquireVerification(missing, CURRENT_DIGEST, null);

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") {
      return;
    }

    expect(outcome.evidence.failure.kind).toBe("missing");
    expect(outcome.evidence.failure.detail).toContain(
      "No file exists at nav-absent-verification.json.",
    );
    expect(outcome.warning).toContain("Verification evidence is unavailable.");
  });

  it("names invalid JSON as not-json", async () => {
    const path = await file("broken.json", "{");
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(
      outcome.evidence?.status === "unavailable" &&
        outcome.evidence.failure.kind,
    ).toBe("not-json");
  });

  it("names another artifact kind as not a verification artifact", async () => {
    const path = await file(
      "other.json",
      JSON.stringify({ schemaVersion: 1, kind: "exception-register" }),
    );
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(
      outcome.evidence?.status === "unavailable" &&
        outcome.evidence.failure.kind,
    ).toBe("not-a-verification-evidence");
  });

  it("refuses an unsupported schema version", async () => {
    const path = await file(
      "future.json",
      JSON.stringify({ ...artifactOf(), schemaVersion: 2 }),
    );
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") {
      return;
    }

    expect(outcome.evidence.failure.kind).toBe("unsupported-version");
    expect(outcome.evidence.failure.detail).toContain(
      "verification schema version 2",
    );
  });

  it("keeps a partial artifact available instead of turning it into a failure", async () => {
    const artifact = artifactOf({
      checks: {
        resolvedTree: {
          state: "unknown",
          evidence: unknown("the tree was not inspected"),
          source: unknown("no inspector ran"),
          observedAt: unknown("nothing was observed"),
        },
      },
    });
    const path = await canonical(artifact);
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(outcome.evidence).toEqual({ status: "available", artifact });
  });

  it("rejects an artifact above the byte cap", async () => {
    const padding = "x".repeat(1_048_577);
    const path = await canonical({
      ...artifactOf({ checks: completeChecks() }),
      padding,
    } as never);
    const outcome = await acquireVerification(path, CURRENT_DIGEST, null);

    expect(outcome.evidence?.status).toBe("unavailable");
    if (outcome.evidence?.status !== "unavailable") {
      return;
    }

    expect(outcome.evidence.failure.kind).toBe("unreadable");
    expect(outcome.evidence.failure.detail).toContain("larger than");
  });

  it("falls back to a generic label for an unsafe basename", () => {
    expect(verificationLabelOf(`/${"x".repeat(130)}.json`)).toBe(
      "verification artifact",
    );
  });

  it("does not throw when reading an arbitrary path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nav-verification-"));
    dirs.push(dir);
    await mkdir(join(dir, "folder"));
    const read = await readVerificationArtifact(join(dir, "folder"));

    expect(read.ok).toBe(false);
  });
});
