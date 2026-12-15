import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AuditReport,
  ExceptionEvidence,
} from "@npm-audit-visualizer/contract";
import { afterEach, describe, expect, it } from "vitest";
import type { ExceptionAlignmentFinding } from "../../src/report/exception-align.js";
import {
  acquireExceptions,
  bindExceptionSubject,
  exceptionFindingsOf,
  readExceptionArtifact,
} from "../../src/report/exceptions.js";
import {
  artifactOf,
  REPORT_DIGEST,
  recordOf,
  unknown,
} from "../exception-fixtures.js";

const NOW = new Date("2026-02-01T00:00:00Z");

const finding: ExceptionAlignmentFinding = {
  id: "minimist",
  name: "minimist",
  range: "<=0.2.3 || 1.0.0 - 1.2.5",
  advisories: [
    {
      url: "https://github.com/advisories/GHSA-vh95-rmgr-6w4m",
      source: 1095524,
    },
  ],
};

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const file = async (name: string, content: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "nav-exceptions-"));
  dirs.push(dir);
  const filePath = join(dir, name);
  await writeFile(filePath, content, "utf8");
  return filePath;
};

const canonical = async (artifact = artifactOf()): Promise<string> =>
  file("exceptions.json", JSON.stringify(artifact));

const unavailableOf = (evidence: ExceptionEvidence | null) => {
  expect(evidence?.status).toBe("unavailable");
  if (evidence?.status !== "unavailable") {
    throw new Error("expected unavailable evidence");
  }

  return evidence;
};

describe("canonical acquisition", () => {
  it("returns null evidence and no warning when no artifact is supplied", async () => {
    const outcome = await acquireExceptions(
      null,
      [finding],
      REPORT_DIGEST,
      NOW,
    );

    expect(outcome).toEqual({ evidence: null, warning: null });
  });

  it("admits a report-scoped artifact whose digest matches and evaluates at the injected instant", async () => {
    const path = await canonical();
    const outcome = await acquireExceptions(
      path,
      [finding],
      REPORT_DIGEST,
      NOW,
    );

    expect(outcome.warning).toBeNull();
    expect(outcome.evidence?.status).toBe("available");
    if (outcome.evidence?.status !== "available") {
      return;
    }

    expect(outcome.evidence.evaluatedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(outcome.evidence.artifact.subject).toEqual({
      kind: "report",
      digest: REPORT_DIGEST,
    });
    expect(outcome.evidence.alignment.reviews).toHaveLength(1);
    expect(outcome.evidence.alignment.reviews[0]?.state).toBe("active");
    expect(outcome.evidence.alignment.findings.minimist).toEqual([0]);

    const read = await readExceptionArtifact(path);
    expect(read.ok && read.format).toBe("canonical");
  });

  it("refuses a report-scoped artifact for another report and keeps the directory out", async () => {
    const path = await canonical(
      artifactOf({
        subject: { kind: "report", digest: `sha256:${"b".repeat(64)}` },
      }),
    );
    const outcome = await acquireExceptions(
      path,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    const evidence = unavailableOf(outcome.evidence);

    expect(evidence.failure.kind).toBe("digest-mismatch");
    expect(evidence.failure.detail).toContain(REPORT_DIGEST);
    expect(evidence.failure.detail).toContain(`sha256:${"b".repeat(64)}`);
    expect(evidence.artifactLabel).toBe("exceptions.json");
    expect(
      outcome.warning?.startsWith("Exception evidence is unavailable."),
    ).toBe(true);
    expect(JSON.stringify(evidence)).not.toContain(tmpdir());
  });

  it("admits a project-scoped artifact with its scope kept as stated or unknown", async () => {
    const stated = await canonical(
      artifactOf({
        subject: { kind: "project", label: "checkout-service" },
      }),
    );
    const statedOutcome = await acquireExceptions(
      stated,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    expect(statedOutcome.evidence?.status).toBe("available");
    expect(
      statedOutcome.evidence?.status === "available" &&
        statedOutcome.evidence.artifact.subject,
    ).toEqual({
      kind: "project",
      label: "checkout-service",
    });

    const unknownLabel = await canonical(
      artifactOf({
        subject: {
          kind: "project",
          label: unknown("the source states no project label"),
        },
      }),
    );
    const unknownOutcome = await acquireExceptions(
      unknownLabel,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    expect(unknownOutcome.evidence?.status).toBe("available");
  });

  it("binds a report subject only to the exact digest", () => {
    const artifact = artifactOf();
    expect(
      bindExceptionSubject(artifact, "exceptions.json", REPORT_DIGEST),
    ).toEqual({ ok: true, artifact });
    expect(
      bindExceptionSubject(
        artifact,
        "exceptions.json",
        `sha256:${"f".repeat(64)}`,
      ).ok,
    ).toBe(false);
  });

  it("turns missing and directory inputs into named unavailable states", async () => {
    const missing = await acquireExceptions(
      join(tmpdir(), "nav-does-not-exist", "exceptions.json"),
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    const missingEvidence = unavailableOf(missing.evidence);
    expect(missingEvidence.failure.kind).toBe("missing");
    expect(missingEvidence.artifactLabel).toBe("exceptions.json");
    expect(missingEvidence.failure.detail).not.toContain("nav-does-not-exist");

    const dir = await mkdtemp(join(tmpdir(), "nav-exceptions-"));
    dirs.push(dir);
    await mkdir(join(dir, "exceptions.json"));
    const unreadable = await acquireExceptions(
      join(dir, "exceptions.json"),
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    expect(unavailableOf(unreadable.evidence).failure.kind).toBe("unreadable");
  });

  it("rejects invalid JSON, wrong shape, and a later schema version as named failures", async () => {
    const invalid = await acquireExceptions(
      await file("exceptions.json", "{ nope"),
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    expect(unavailableOf(invalid.evidence).failure.kind).toBe("not-json");

    const shape = await acquireExceptions(
      await file("exceptions.json", JSON.stringify({ schemaVersion: 1 })),
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    const shapeEvidence = unavailableOf(shape.evidence);
    expect(shapeEvidence.failure.kind).toBe("not-an-exception-register");

    const later = await acquireExceptions(
      await file(
        "exceptions.json",
        JSON.stringify({ schemaVersion: 2, kind: "exception-register" }),
      ),
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    const laterEvidence = unavailableOf(later.evidence);
    expect(laterEvidence.failure.kind).toBe("unsupported-version");
    expect(laterEvidence.failure.detail).toContain("version 2");
  });

  it("rejects a file above the byte limit without touching the audit", async () => {
    const big = await file("exceptions.json", " ".repeat(1_048_577));
    const outcome = await acquireExceptions(big, [finding], REPORT_DIGEST, NOW);
    const evidence = unavailableOf(outcome.evidence);

    expect(evidence.failure.kind).toBe("unreadable");
    expect(evidence.failure.detail).toContain("larger than 1048576 bytes");
  });

  it("returns comparison-limit with no partial alignment when the budget is exhausted", async () => {
    const path = await canonical(
      artifactOf({
        records: [
          recordOf({
            package: {
              name: "minimist",
              range: "<=9.0.0",
              paths: unknown(),
            },
          }),
        ],
      }),
    );
    const outcome = await acquireExceptions(
      path,
      [finding],
      REPORT_DIGEST,
      NOW,
      undefined,
      0,
    );

    expect(unavailableOf(outcome.evidence).failure.kind).toBe(
      "comparison-limit",
    );
  });

  it("uses a safe artifact label when the supplied basename is not one", async () => {
    const longName = `${"x".repeat(121)}.json`;
    const dir = await mkdtemp(join(tmpdir(), "nav-exceptions-"));
    dirs.push(dir);
    const longPath = join(dir, longName);
    const outcome = await acquireExceptions(
      longPath,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    const evidence = unavailableOf(outcome.evidence);
    expect(evidence.artifactLabel).toBe("exception artifact");
    expect(evidence.failure.detail).not.toContain("x".repeat(121));
  });
});

describe("adapter acquisition", () => {
  it("admits a .nsprc file as project-scoped evidence and names its format", async () => {
    const path = await file(
      ".nsprc",
      [
        "GHSA-vh95-rmgr-6w4m:",
        "  notes: Accepted while the loader is replaced.",
        "  expiry: 2026-04-01",
      ].join("\n"),
    );
    const read = await readExceptionArtifact(path);
    expect(read.ok && read.format).toBe("nsprc");

    const outcome = await acquireExceptions(
      path,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    expect(outcome.warning).toBeNull();
    expect(outcome.evidence?.status).toBe("available");
    if (outcome.evidence?.status !== "available") {
      return;
    }

    expect(outcome.evidence.artifact.subject.kind).toBe("project");
    expect(outcome.evidence.artifact.data.records[0]?.justification).toEqual({
      origin: "asserted",
      value: "Accepted while the loader is replaced.",
    });
    expect(outcome.evidence.alignment.reviews[0]?.match.state).toBe("matched");
    expect(outcome.evidence.alignment.reviews[0]?.state).toBe("active");

    expect(JSON.stringify(outcome.evidence)).not.toContain(tmpdir());
  });

  it("admits an audit-ci JSONC file and selects its adapter by name", async () => {
    const path = await file(
      "audit-ci.jsonc",
      `{
        // comment
        "allowlist": ["GHSA-vh95-rmgr-6w4m"],
      }`,
    );
    const read = await readExceptionArtifact(path);
    expect(read.ok && read.format).toBe("audit-ci");

    const outcome = await acquireExceptions(
      path,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    expect(outcome.evidence?.status).toBe("available");
    if (outcome.evidence?.status === "available") {
      expect(outcome.evidence.artifact.data.records[0]?.source.artifact).toBe(
        "audit-ci.jsonc",
      );
    }
  });

  it("reports an adapter parse failure as a named unavailable state", async () => {
    const path = await file(".nsprc", "a: 1\na: 2");
    const outcome = await acquireExceptions(
      path,
      [finding],
      REPORT_DIGEST,
      NOW,
    );
    const evidence = unavailableOf(outcome.evidence);

    expect(evidence.failure.kind).toBe("not-json");
    expect(evidence.failure.detail).toContain("could not be parsed as YAML");
  });
});

describe("finding projection", () => {
  it("projects advisory URL and source and finding identity without titles or CWE ids", () => {
    const report: AuditReport = {
      auditReportVersion: 2,
      metadata: {
        vulnerabilities: {
          info: 0,
          low: 1,
          moderate: 0,
          high: 0,
          critical: 0,
          total: 1,
        },
        dependencies: {
          prod: 1,
          dev: 0,
          optional: 0,
          peer: 0,
          peerOptional: 0,
          total: 1,
        },
      },
      vulnerabilities: {
        minimist: {
          name: "minimist",
          severity: "low",
          isDirect: true,
          via: [
            {
              source: 1095524,
              name: "minimist",
              dependency: "minimist",
              title: "Prototype Pollution in minimist",
              url: "https://github.com/advisories/GHSA-vh95-rmgr-6w4m",
              severity: "low",
              cwe: ["CWE-1321"],
              cvss: { score: 0, vectorString: null },
              range: "<=0.2.3 || 1.0.0 - 1.2.5",
            },
          ],
          effects: [],
          range: "<=0.2.3 || 1.0.0 - 1.2.5",
          nodes: ["node_modules/minimist"],
          fixAvailable: false,
        },
      },
    };
    const projected = exceptionFindingsOf(report);

    expect(projected).toEqual([
      {
        id: "minimist",
        name: "minimist",
        range: "<=0.2.3 || 1.0.0 - 1.2.5",
        advisories: [
          {
            url: "https://github.com/advisories/GHSA-vh95-rmgr-6w4m",
            source: 1095524,
          },
        ],
      },
    ]);
  });
});
