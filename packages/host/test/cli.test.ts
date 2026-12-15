import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CONTEXT_SCHEMA_VERSION,
  type Context,
  LIFECYCLE_SCHEMA_VERSION,
  type Lifecycle,
} from "@npm-audit-visualizer/contract";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import {
  type AuditResult,
  auditProject,
  runProcess,
} from "../src/report/audit.js";
import { digestOf } from "../src/report/identity.js";
import { readReport } from "../src/report/read.js";
import {
  artifactOf,
  asserted,
  recordOf,
  unknown,
} from "./exception-fixtures.js";
import {
  createTemporaryAssets,
  type TemporaryAssets,
  waitFor,
} from "./support.js";
import {
  completeChecks,
  suppliedAttribution,
  artifactOf as verificationArtifactOf,
} from "./verification-fixtures.js";

let assets: TemporaryAssets;

const fixturePath = (name: string): string =>
  new URL(`../../contract/test/fixtures/${name}.json`, import.meta.url)
    .pathname;

const fixtureReport = async () => {
  const read = await readReport(
    fixturePath("few-vulnerabilities-audit-report"),
  );

  if (!read.ok) {
    throw new Error("the fixture must be a valid report");
  }

  return read.report;
};

type Harness = {
  out: string[];
  err: string[];
  opened: string[];
  audited: string[];
  controller: AbortController;
  io: Parameters<typeof run>[1];
};

const harness = (
  signal?: AbortSignal,
  audit: Parameters<typeof run>[1]["auditProject"] = async () => {
    throw new Error("the automatic audit was not expected to run");
  },
): Harness => {
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  const audited: string[] = [];
  const controller = new AbortController();

  return {
    out,
    err,
    opened,
    audited,
    controller,
    io: {
      cwd: "/caller/project",
      assetsDir: assets.directory,
      auditProject: (cwd, innerSignal) => {
        audited.push(cwd);
        return audit(cwd, innerSignal);
      },
      now: () => new Date("2026-11-26T03:30:00Z"),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      openSurface: (url) => opened.push(url),
      signal: signal ?? controller.signal,
    },
  };
};

const auditReturning =
  (result: AuditResult): Parameters<typeof run>[1]["auditProject"] =>
  async () =>
    result;

beforeEach(async () => {
  assets = await createTemporaryAssets();
});

afterEach(async () => {
  await assets.dispose();
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("run timestamps", () => {
  it("serves an unknown audit time and no observation when it reads a file", async () => {
    const sink = harness();
    const filePath = fixturePath("few-vulnerabilities-audit-report");
    const done = run(["--file", filePath, "--port", "0", "--no-open"], sink.io);

    const address = await addressOf(sink);
    const response = await fetch(`${address}/report.json`);
    const body = (await response.json()) as {
      timestamps: {
        auditTime: unknown;
        observedAt: unknown;
        builtAt: string;
      };
    };

    expect(body.timestamps.auditTime).toEqual({
      unknown: "npm audit --json states no creation time",
    });
    // A file read observed nothing, so it must not borrow the read instant.
    expect(body.timestamps.observedAt).toEqual({
      unknown: "the report was read from a file, so this tool observed nothing",
    });
    expect(body.timestamps.builtAt).toBe("2026-11-26T03:30:00.000Z");

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("serves the observation instant when it ran the audit", async () => {
    const sink = harness(
      undefined,
      auditReturning({
        ok: true,
        report: await fixtureReport(),
        digest: `sha256:${"1".repeat(64)}`,
        observedAt: "2026-11-26T03:29:00.000Z",
      }),
    );
    const done = run(["--port", "0", "--no-open"], sink.io);

    const address = await addressOf(sink);
    const response = await fetch(`${address}/report.json`);
    const body = (await response.json()) as {
      timestamps: { auditTime: unknown; observedAt: unknown };
    };

    expect(body.timestamps.observedAt).toBe("2026-11-26T03:29:00.000Z");
    expect(body.timestamps.auditTime).toEqual({
      unknown: "npm audit --json states no creation time",
    });

    sink.controller.abort();
    expect(await done).toBe(0);
  });
});

describe("run", () => {
  it("audits the caller's directory when no report is given", async () => {
    const sink = harness(
      undefined,
      auditReturning({
        ok: true,
        report: await fixtureReport(),
        digest: `sha256:${"1".repeat(64)}`,
        observedAt: "2026-11-26T03:29:00Z",
      }),
    );
    const done = run(["--port", "0", "--no-open"], sink.io);

    const address = await addressOf(sink);
    expect(sink.audited).toEqual(["/caller/project"]);

    const response = await fetch(`${address}/report.json`);
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      findings: unknown[];
      sources: { label: string; createdAt: unknown }[];
    };
    expect(body.findings.length).toBeGreaterThan(0);
    // The audit ran here, so the label must be the phrase and never the
    // caller's directory, which the run did receive as "/caller/project".
    expect(body.sources[0]?.label).toBe("npm audit in the current project");
    expect(body.sources[0]?.createdAt).toEqual({
      unknown: "npm audit --json states no creation time",
    });
    expect(JSON.stringify(body.sources)).not.toContain("/caller/project");

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("stops with 130 when the automatic audit is interrupted", async () => {
    const sink = harness(
      undefined,
      auditReturning({ ok: false, failure: { kind: "aborted" } }),
    );
    const code = await run([], sink.io);

    expect(code).toBe(130);
    expect(sink.out.join("\n")).not.toContain("http://localhost");
    expect(sink.opened).toEqual([]);
  });

  it("names an audit failure and serves nothing", async () => {
    const sink = harness(
      undefined,
      auditReturning({
        ok: false,
        failure: { kind: "unavailable", reason: "spawn npm ENOENT" },
      }),
    );
    const code = await run([], sink.io);

    expect(code).toBe(1);
    expect(sink.err.join("\n")).toContain("ENOENT");
    expect(sink.err.join("\n")).toContain("--file");
    expect(sink.out.join("\n")).not.toContain("http://localhost");
    expect(sink.opened).toEqual([]);
  });

  it("refuses a port that is not a port", async () => {
    const sink = harness();
    const code = await run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "seventy",
      ],
      sink.io,
    );

    expect(code).toBe(1);
    expect(sink.err.join("\n")).toContain("0 to 65535");
  });

  it("refuses an option it does not know", async () => {
    const sink = harness();
    const code = await run(["--files", "x.json"], sink.io);

    expect(code).toBe(1);
    expect(sink.err.join("\n").length).toBeGreaterThan(0);
  });

  it("refuses a stray argument", async () => {
    const sink = harness();
    const code = await run(["report.json"], sink.io);

    expect(code).toBe(1);
    expect(sink.err.join("\n")).toContain("--file");
  });

  it("prints usage and succeeds for --help", async () => {
    const sink = harness();
    const code = await run(["--help"], sink.io);

    expect(code).toBe(0);
    expect(sink.out.join("\n")).toContain("npm-audit-visualizer");
    expect(sink.out.join("\n")).toContain("--no-open");
    expect(sink.out.join("\n")).toContain("current directory");
    expect(sink.out.join("\n")).toContain("--file");
    expect(sink.out.join("\n")).toContain("--context");
  });

  it("prints the reason and fails when the report is missing", async () => {
    const sink = harness();
    const code = await run(["--file", "/no/such/report.json"], sink.io);

    expect(code).toBe(1);
    expect(sink.err.join("\n")).toContain("/no/such/report.json");
    expect(sink.out.join("\n")).not.toContain("http://localhost");
  });

  it("prints the address it is serving and opens it", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
      ],
      sink.io,
    );

    await waitFor(
      () => sink.out.some((line) => line.includes("http://localhost")),
      "the address to be printed",
    );

    await waitFor(() => sink.opened.length === 1, "the surface to be opened");
    expect(sink.opened[0]).toMatch(/^http:\/\/localhost:\d+$/);
    expect(sink.out.join("\n")).toContain(sink.opened[0]);
    expect(sink.out.join("\n")).toContain("Ctrl-C");
    expect(sink.audited).toEqual([]);

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("does not open a browser when asked not to", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    await waitFor(
      () => sink.out.some((line) => line.includes("http://localhost")),
      "the address to be printed",
    );

    expect(sink.opened).toEqual([]);

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("stops with 130 when the signal has already fired", async () => {
    const controller = new AbortController();
    controller.abort();
    const sink = harness(controller.signal);
    const code = await run(
      ["--file", fixturePath("few-vulnerabilities-audit-report")],
      sink.io,
    );

    expect(code).toBe(130);
    expect(sink.out.join("\n")).not.toContain("http://localhost");
  });

  it("labels a file source with the file's own name and no directory", async () => {
    const sink = harness();
    const filePath = fixturePath("few-vulnerabilities-audit-report");
    const done = run(["--file", filePath, "--port", "0", "--no-open"], sink.io);

    const address = await addressOf(sink);
    const response = await fetch(`${address}/report.json`);
    const body = (await response.json()) as {
      sources: { label: string; schemaVersion: string | null }[];
    };

    expect(body.sources[0]?.label).toBe(
      "few-vulnerabilities-audit-report.json",
    );
    expect(body.sources[0]?.schemaVersion).toBe("2");
    expect(JSON.stringify(body.sources)).not.toContain(
      path.dirname(filePath).replace(/^\//, ""),
    );

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("prints the stages it goes through when asked to debug", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--debug",
        "--no-open",
      ],
      sink.io,
    );

    await waitFor(
      () => sink.out.some((line) => line.includes("http://localhost")),
      "the address to be printed",
    );

    expect(sink.out.join("\n")).toContain("Reading ");
    expect(sink.out.join("\n")).toContain("findings");

    sink.controller.abort();
    await done;
  });
});

describe("a context artifact", () => {
  it("carries the statements the report leaves out", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const read = await readReport(reportPath);

    if (!read.ok) {
      throw new Error("the fixture must be a valid report");
    }

    const contextPath = await writeContext(contextFor(read.digest));
    const sink = harness();
    const done = run(
      [
        "--file",
        reportPath,
        "--context",
        contextPath,
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(address + "/report.json");
    const body = (await response.json()) as {
      context: { projectLabel: string; dependencyScope: string } | null;
    };

    expect(body.context?.projectLabel).toBe("checkout-service");
    // The scope npm was asked for is a statement about the audit, and the page
    // shows the report's counts beside it rather than instead of it.
    expect(body.context?.dependencyScope).toBe("production");

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("refuses a context about another report before it serves anything", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const other = "sha256:" + "5".repeat(64);
    const contextPath = await writeContext(contextFor(other));
    const sink = harness();
    const code = await run(
      [
        "--file",
        reportPath,
        "--context",
        contextPath,
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    expect(code).toBe(1);
    expect(sink.out).toEqual([]);

    const sentence = sink.err.join("\n");

    expect(sentence).toContain(other);
    expect(sentence).toContain("is refused rather than attached");
  });

  it("refuses a context file that is not there", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const sink = harness();
    const code = await run(
      [
        "--file",
        reportPath,
        "--context",
        path.join(tmpdir(), "nav-absent-context.json"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    expect(code).toBe(1);
    expect(sink.out).toEqual([]);
    expect(sink.err.join("\n")).toContain("--context");
  });

  it("binds a context to the report an automatic audit produced", async () => {
    const digest = "sha256:" + "6".repeat(64);
    const contextPath = await writeContext(contextFor(digest));
    const sink = harness(
      undefined,
      auditReturning({
        ok: true,
        report: await fixtureReport(),
        digest,
        observedAt: "2026-11-26T03:29:00Z",
      }),
    );
    const done = run(
      ["--context", contextPath, "--port", "0", "--no-open"],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(address + "/report.json");
    const body = (await response.json()) as {
      context: { projectLabel: string } | null;
    };

    expect(body.context?.projectLabel).toBe("checkout-service");

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("serves no context when none was supplied", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(address + "/report.json");
    const body = (await response.json()) as { context: unknown };

    expect(body.context).toBeNull();

    sink.controller.abort();
    expect(await done).toBe(0);
  });
});

describe("a lifecycle artifact", () => {
  it("serves aligned lifecycle evidence beside the findings", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const read = await readReport(reportPath);

    if (!read.ok) {
      throw new Error("the fixture must be a valid report");
    }

    const lifecyclePath = await writeLifecycle({
      ...lifecycleFor(read.digest),
      packagesExamined: [
        "nodemon",
        "semver",
        "simple-update-notifier",
        "other",
      ],
      records: [
        {
          name: "nodemon",
          range: "2.0.19 - 2.0.22",
          state: "deprecated",
          message: "Use nodemon 3 instead.",
          source: "https://registry.npmjs.org/nodemon",
        },
        {
          name: "semver",
          range: ">=7.0.0 <7.5.0",
          state: "deprecated",
          message: "Partial range note.",
          source: "https://registry.npmjs.org/semver",
        },
        {
          name: "other",
          range: "^1.0.0",
          state: "not-deprecated",
          message: "Still maintained.",
          source: "https://registry.npmjs.org/other",
        },
      ],
    });
    const sink = harness();
    const done = run(
      [
        "--file",
        reportPath,
        "--lifecycle",
        lifecyclePath,
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(address + "/report.json");
    const body = (await response.json()) as {
      lifecycle: {
        status: string;
        alignment: {
          findings: Record<string, unknown>;
          unmatchedRecords: number[];
        };
      };
    };

    expect(body.lifecycle.status).toBe("available");
    expect(body.lifecycle.alignment.findings.nodemon).toEqual({
      state: "certain",
      record: 0,
    });
    expect(body.lifecycle.alignment.findings.semver).toEqual({
      state: "ambiguous",
      candidates: [1],
      reason: "range-overlap",
    });
    expect(body.lifecycle.alignment.findings["simple-update-notifier"]).toEqual(
      {
        state: "none",
        reason: "no-record",
      },
    );
    expect(body.lifecycle.alignment.unmatchedRecords).toEqual([2]);
    expect(sink.err).toEqual([]);

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("names a failed lifecycle artifact while the audit still renders", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const sink = harness();
    const done = run(
      [
        "--file",
        reportPath,
        "--lifecycle",
        path.join(tmpdir(), "nav-absent-lifecycle.json"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(address + "/report.json");
    const body = (await response.json()) as {
      lifecycle: {
        status: string;
        artifactLabel: string;
        failure: { kind: string; detail: string };
      };
      metadata: { vulnerabilities: { total: number } };
      findings: unknown[];
    };

    expect(body.lifecycle.status).toBe("unavailable");
    expect(body.lifecycle.failure.kind).toBe("missing");
    expect(body.lifecycle.artifactLabel).toBe("nav-absent-lifecycle.json");
    expect(JSON.stringify(body.lifecycle)).not.toContain(
      tmpdir().replace(/^\//, ""),
    );
    // The audit renders unchanged beside the failed optional artifact.
    expect(body.metadata.vulnerabilities.total).toBe(3);
    expect(body.findings).toHaveLength(3);
    expect(sink.err.join("\n")).toContain("Lifecycle evidence is unavailable");

    sink.controller.abort();
    expect(await done).toBe(0);
  });

  it("still refuses the run when the primary report cannot be read", async () => {
    const sink = harness();
    const lifecyclePath = await writeLifecycle(
      lifecycleFor("sha256:" + "1".repeat(64)),
    );
    const code = await run(
      [
        "--file",
        path.join(tmpdir(), "nav-absent-report.json"),
        "--lifecycle",
        lifecyclePath,
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    expect(code).toBe(1);
    expect(sink.out).toEqual([]);
  });

  it("serves no lifecycle when none was supplied", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(address + "/report.json");
    const body = (await response.json()) as { lifecycle: unknown };

    expect(body.lifecycle).toBeNull();

    sink.controller.abort();
    expect(await done).toBe(0);
  });
});

type ExceptionsBody = {
  exceptions:
    | {
        status: "available";
        evaluatedAt: string;
        alignment: {
          findings: Record<string, number[]>;
          reviews: Array<{ state: string; match: { state: string } }>;
        };
        artifact: {
          subject: unknown;
          data: { records: Array<{ source: { artifact: string } }> };
        };
      }
    | {
        status: "unavailable";
        artifactLabel: string;
        failure: { kind: string; detail: string };
      }
    | null;
  metadata: { vulnerabilities: { total: number } };
  findings: Array<{ id: string; remediation: unknown }>;
};

const reportDigestOf = async (reportPath: string): Promise<string> =>
  digestOf(new Uint8Array(await readFile(reportPath)));

const semverExceptionArtifact = (digest: string) =>
  artifactOf({
    subject: { kind: "report", digest },
    records: [
      recordOf({
        id: "EX-SEMVER",
        advisoryIds: ["GHSA-c2qf-rxjj-qqgw"],
        package: {
          name: "semver",
          range: unknown("the register states no version range"),
          paths: unknown("the register states no package path"),
        },
        createdAt: "2026-01-01T00:00:00Z",
        expiresAt: "2027-04-01T00:00:00Z",
        reviewDate: "2027-03-01T00:00:00Z",
        owner: asserted("Security lead"),
        justification: asserted("Accepted while the build tool is replaced."),
      }),
    ],
  });

const writeException = async (name: string, body: unknown): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), "nav-exceptions-"));
  temporaryDirectories.push(directory);
  const filePath = path.join(directory, name);
  await writeFile(
    filePath,
    typeof body === "string" ? body : JSON.stringify(body),
    "utf8",
  );

  return filePath;
};

const serveWith = async (
  reportPath: string,
  exceptionPath: string,
): Promise<{ body: ExceptionsBody; sink: Harness }> => {
  const sink = harness();
  const done = run(
    [
      "--file",
      reportPath,
      "--exceptions",
      exceptionPath,
      "--port",
      "0",
      "--no-open",
    ],
    sink.io,
  );
  const address = await addressOf(sink);
  const response = await fetch(address + "/report.json");
  const body = (await response.json()) as ExceptionsBody;

  sink.controller.abort();
  expect(await done).toBe(0);

  return { body, sink };
};

describe("run with exceptions", () => {
  it("serves aligned exception evidence without changing the audit or its remediation", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const exceptionPath = await writeException(
      "exceptions.json",
      semverExceptionArtifact(await reportDigestOf(reportPath)),
    );
    const { body, sink } = await serveWith(reportPath, exceptionPath);

    expect(body.exceptions?.status).toBe("available");
    if (body.exceptions?.status !== "available") {
      return;
    }

    expect(body.exceptions.evaluatedAt).toBe("2026-11-26T03:30:00.000Z");
    expect(body.exceptions.alignment.findings.semver).toEqual([0]);
    expect(body.exceptions.alignment.findings.nodemon).toEqual([]);
    expect(body.exceptions.alignment.reviews[0]).toMatchObject({
      state: "active",
      match: { state: "matched" },
    });
    expect(body.metadata.vulnerabilities.total).toBe(3);
    expect(body.findings).toHaveLength(3);
    expect(
      body.findings.find((finding) => finding.id === "semver")?.remediation,
    ).toEqual({ state: "change-target-incomplete", target: null });
    expect(sink.err).toEqual([]);
  });

  it("names a failed exception artifact while the audit still renders", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const { body, sink } = await serveWith(
      reportPath,
      path.join(tmpdir(), "nav-absent-exceptions.json"),
    );

    expect(body.exceptions?.status).toBe("unavailable");
    if (body.exceptions?.status !== "unavailable") {
      return;
    }

    expect(body.exceptions.failure.kind).toBe("missing");
    expect(body.exceptions.artifactLabel).toBe("nav-absent-exceptions.json");
    expect(body.exceptions.failure.detail).not.toContain(
      tmpdir().replace(/^\//, ""),
    );
    expect(body.metadata.vulnerabilities.total).toBe(3);
    expect(body.findings).toHaveLength(3);
    expect(sink.err.join("\n")).toContain("Exception evidence is unavailable");
  });

  it("reads .nsprc and audit-ci files through the real command", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const nsprcPath = await writeException(
      ".nsprc",
      [
        "GHSA-c2qf-rxjj-qqgw:",
        "  notes: Accepted while the build tool is replaced.",
        "  expiry: 2027-04-01",
      ].join("\n"),
    );
    const auditCiPath = await writeException(
      "audit-ci.jsonc",
      `{
        // supplied for this report
        "allowlist": ["GHSA-c2qf-rxjj-qqgw"],
      }`,
    );

    for (const [path, label, state] of [
      [nsprcPath, ".nsprc", "active"],
      [auditCiPath, "audit-ci.jsonc", "no-expiry"],
    ] as const) {
      const { body } = await serveWith(reportPath, path);
      expect(body.exceptions?.status).toBe("available");
      if (body.exceptions?.status !== "available") {
        continue;
      }

      expect(body.exceptions.alignment.findings.semver).toEqual([0]);
      expect(body.exceptions.alignment.reviews[0]?.state).toBe(state);
      expect(body.exceptions.artifact.data.records[0]?.source.artifact).toBe(
        label,
      );
    }
  });

  it("serves no exception evidence when none was supplied", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );
    const address = await addressOf(sink);
    const body = (await (
      await fetch(address + "/report.json")
    ).json()) as ExceptionsBody;

    expect(body.exceptions).toBeNull();
    expect(body.metadata.vulnerabilities.total).toBe(3);

    sink.controller.abort();
    expect(await done).toBe(0);
  });
});

type VerificationBody = {
  verification:
    | {
        status: "available";
        artifact: {
          data: { checks: Record<string, { state: string } | undefined> };
        };
      }
    | {
        status: "unavailable";
        artifactLabel: string;
        failure: { kind: string; detail: string };
      }
    | null;
  comparison:
    | {
        status: "available";
        previousLabel: string;
        counts: { new: number; persistent: number; noLongerReported: number };
        entries: Array<{ key: string; classification: string }>;
        limitations: string[];
      }
    | {
        status: "unavailable";
        artifactLabel: string;
        failure: { kind: string; detail: string };
      }
    | null;
  outcomes: Array<{
    key: string;
    name: string;
    outcome: string;
    basis: string;
  }>;
  resolvedTree:
    | {
        status: "available";
        artifact: { reportDigest: string; instances: Array<{ name: string }> };
        alignment: { findings: Record<string, { state: string }> };
      }
    | {
        status: "unavailable";
        artifactLabel: string;
        failure: { kind: string; detail: string };
      }
    | null;
  metadata: { vulnerabilities: { total: number } };
  findings: Array<{ id: string }>;
};

const serveArgs = async (
  args: string[],
): Promise<{ body: VerificationBody; sink: Harness }> => {
  const sink = harness();
  const done = run([...args, "--port", "0", "--no-open"], sink.io);
  const address = await addressOf(sink);
  const body = (await (
    await fetch(address + "/report.json")
  ).json()) as VerificationBody;

  sink.controller.abort();
  expect(await done).toBe(0);

  return { body, sink };
};

describe("run with remediation evidence", () => {
  it("compares an optional previous report without calling a missing finding fixed", async () => {
    const { body } = await serveArgs([
      "--file",
      fixturePath("few-vulnerabilities-audit-report"),
      "--previous",
      fixturePath("many-vulnerabilities-audit-report"),
    ]);

    expect(body.comparison?.status).toBe("available");
    if (body.comparison?.status !== "available") {
      return;
    }

    expect(body.comparison.previousLabel).toBe(
      "many-vulnerabilities-audit-report.json",
    );
    expect(body.comparison.counts).toEqual({
      new: 2,
      persistent: 1,
      noLongerReported: 91,
    });
    expect(
      body.comparison.entries.find((entry) => entry.key === "semver")
        ?.classification,
    ).toBe("persistent");
    expect(body.comparison.limitations.join(" ")).toContain(
      "severity threshold",
    );
    expect(body.comparison.limitations.join(" ")).toContain("called fixed");
    expect(
      body.outcomes.filter((entry) => entry.outcome === "NO_LONGER_REPORTED"),
    ).toHaveLength(91);
    expect(
      body.outcomes.filter((entry) => entry.outcome === "STILL_REPORTED"),
    ).toHaveLength(1);
    expect(body.metadata.vulnerabilities.total).toBe(3);
    expect(body.verification).toBeNull();
  });

  it("names a failed previous report and still serves the audit", async () => {
    const missing = path.join(tmpdir(), "nav-absent-previous-evidence.json");
    const { body, sink } = await serveArgs([
      "--file",
      fixturePath("few-vulnerabilities-audit-report"),
      "--previous",
      missing,
    ]);

    expect(body.comparison?.status).toBe("unavailable");
    if (body.comparison?.status !== "unavailable") {
      return;
    }

    expect(body.comparison.failure.kind).toBe("missing");
    expect(body.comparison.artifactLabel).toBe(
      "nav-absent-previous-evidence.json",
    );
    expect(body.comparison.failure.detail).not.toContain(
      tmpdir().replace(/^\//, ""),
    );
    expect(body.outcomes).toEqual([]);
    expect(body.findings).toHaveLength(3);
    expect(body.metadata.vulnerabilities.total).toBe(3);
    expect(sink.err.join("\n")).toContain("Comparison evidence is unavailable");
  });

  it("serves verification evidence with separate checks and honest outcomes", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const digest = await reportDigestOf(reportPath);
    const checks = completeChecks({
      auditStatus: {
        ...completeChecks().auditStatus!,
        state: "still-reported",
      },
    });
    const verificationPath = await writeException(
      "verification.json",
      verificationArtifactOf({
        subject: { kind: "report", digest },
        checks,
      }),
    );
    const { body, sink } = await serveArgs([
      "--file",
      reportPath,
      "--verification",
      verificationPath,
    ]);

    expect(body.verification?.status).toBe("available");
    if (body.verification?.status !== "available") {
      return;
    }

    expect(body.verification.artifact.data.checks.tests?.state).toBe("pass");
    expect(body.verification.artifact.data.checks.auditStatus?.state).toBe(
      "still-reported",
    );
    expect(body.comparison).toBeNull();
    expect(body.outcomes).toHaveLength(3);
    expect(
      body.outcomes.every((entry) => entry.outcome === "STILL_REPORTED"),
    ).toBe(true);
    expect(body.findings).toHaveLength(3);
    expect(body.metadata.vulnerabilities.total).toBe(3);
    expect(sink.err).toEqual([]);
  });

  it("refuses verification evidence for another report without blocking the audit", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const verificationPath = await writeException(
      "verification.json",
      verificationArtifactOf({
        subject: {
          kind: "report",
          digest: `sha256:${"b".repeat(64)}`,
        },
      }),
    );
    const { body, sink } = await serveArgs([
      "--file",
      reportPath,
      "--verification",
      verificationPath,
    ]);

    expect(body.verification?.status).toBe("unavailable");
    if (body.verification?.status !== "unavailable") {
      return;
    }

    expect(body.verification.failure.kind).toBe("digest-mismatch");
    expect(body.verification.failure.detail).not.toContain(
      tmpdir().replace(/^\//, ""),
    );
    expect(body.outcomes).toEqual([]);
    expect(body.findings).toHaveLength(3);
    expect(sink.err.join("\n")).toContain(
      "Verification evidence is unavailable",
    );
  });

  it("binds a comparison-scoped artifact to both reports", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const previousPath = fixturePath("many-vulnerabilities-audit-report");
    const currentDigest = await reportDigestOf(reportPath);
    const previousDigest = await reportDigestOf(previousPath);
    const matching = await writeException(
      "matching-verification.json",
      verificationArtifactOf({
        subject: {
          kind: "comparison",
          reportDigest: currentDigest,
          previousReportDigest: previousDigest,
        },
      }),
    );
    const mismatched = await writeException(
      "mismatched-verification.json",
      verificationArtifactOf({
        subject: {
          kind: "comparison",
          reportDigest: currentDigest,
          previousReportDigest: `sha256:${"c".repeat(64)}`,
        },
      }),
    );

    const admitted = await serveArgs([
      "--file",
      reportPath,
      "--previous",
      previousPath,
      "--verification",
      matching,
    ]);
    expect(admitted.body.verification?.status).toBe("available");
    expect(admitted.body.comparison?.status).toBe("available");

    const refused = await serveArgs([
      "--file",
      reportPath,
      "--previous",
      previousPath,
      "--verification",
      mismatched,
    ]);
    expect(refused.body.verification?.status).toBe("unavailable");
    expect(
      refused.body.verification?.status === "unavailable" &&
        refused.body.verification.failure.kind,
    ).toBe("digest-mismatch");
    expect(refused.body.findings).toHaveLength(3);
  });

  it("turns a partial verification artifact into an incomplete outcome", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const digest = await reportDigestOf(reportPath);
    const checks = completeChecks();
    delete checks.tests;
    const verificationPath = await writeException(
      "partial-verification.json",
      verificationArtifactOf({
        subject: { kind: "report", digest },
        checks,
      }),
    );
    const { body } = await serveArgs([
      "--file",
      reportPath,
      "--verification",
      verificationPath,
    ]);

    expect(body.verification?.status).toBe("available");
    expect(body.outcomes).toHaveLength(3);
    expect(
      body.outcomes.every(
        (entry) => entry.outcome === "VERIFICATION_INCOMPLETE",
      ),
    ).toBe(true);

    const attributed = await serveArgs([
      "--file",
      reportPath,
      "--verification",
      await writeException(
        "operator-verification.json",
        verificationArtifactOf({
          subject: { kind: "report", digest },
          checks: completeChecks({
            operatorAttribution: suppliedAttribution,
          }),
        }),
      ),
    ]);
    expect(attributed.body.verification?.status).toBe("available");
  });
});

describe("run with resolved-tree evidence", () => {
  const treeFor = (reportDigest: string) => ({
    schemaVersion: 1,
    kind: "resolved-tree",
    producer: { name: "resolved-tree-collector", version: "1.0.0" },
    createdAt: "2026-12-15T02:00:00Z",
    observedAt: "2026-12-15T02:00:01Z",
    reportDigest,
    root: { id: "root", name: "sample", version: "1.0.0" },
    problems: [],
    instances: [
      {
        id: "node_modules/semver",
        name: "semver",
        version: "7.3.5",
        path: "node_modules/semver",
        resolved: "https://registry.npmjs.org/semver/-/semver-7.3.5.tgz",
        workspace: false,
        flags: { extraneous: false, invalid: false, missing: false },
      },
    ],
    edges: [{ parent: "root", child: "node_modules/semver", type: "prod" }],
  });

  it("binds and aligns a resolved tree with the report", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const digest = await reportDigestOf(reportPath);
    const treePath = await writeException(
      "resolved-tree.json",
      treeFor(digest),
    );
    const { body, sink } = await serveArgs([
      "--file",
      reportPath,
      "--tree",
      treePath,
    ]);

    expect(body.resolvedTree?.status).toBe("available");
    if (body.resolvedTree?.status !== "available") {
      return;
    }

    expect(body.resolvedTree.alignment.findings.semver?.state).toBe("aligned");
    expect(body.resolvedTree.alignment.findings.nodemon?.state).toBe(
      "unmatched",
    );
    expect(body.findings).toHaveLength(3);
    expect(sink.err).toEqual([]);
  });

  it("names a failed resolved-tree artifact and still serves the audit", async () => {
    const missing = path.join(tmpdir(), "nav-absent-resolved-tree.json");
    const { body, sink } = await serveArgs([
      "--file",
      fixturePath("few-vulnerabilities-audit-report"),
      "--tree",
      missing,
    ]);

    expect(body.resolvedTree?.status).toBe("unavailable");
    if (body.resolvedTree?.status !== "unavailable") {
      return;
    }

    expect(body.resolvedTree.failure.kind).toBe("missing");
    expect(body.resolvedTree.artifactLabel).toBe(
      "nav-absent-resolved-tree.json",
    );
    expect(body.findings).toHaveLength(3);
    expect(sink.err.join("\n")).toContain(
      "Resolved-tree evidence is unavailable",
    );
  });
});

const temporaryDirectories: string[] = [];

const writeContext = async (
  body: Context | Record<string, unknown>,
): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), "nav-context-"));
  temporaryDirectories.push(directory);
  const filePath = path.join(directory, "context.json");
  await writeFile(filePath, JSON.stringify(body), "utf8");

  return filePath;
};

const contextFor = (reportDigest: string): Context => ({
  schemaVersion: CONTEXT_SCHEMA_VERSION,
  reportDigest,
  producer: { name: "audit-context-writer", version: "0.3.0" },
  createdAt: "2026-11-27T00:00:00Z",
  auditTime: "2026-11-27T00:05:00Z",
  dependencyScope: "production",
  severityThreshold: "high",
  npmVersion: "11.21.3",
  nodeVersion: "26.15.0",
  projectLabel: "checkout-service",
});

const writeLifecycle = async (
  body: Lifecycle | Record<string, unknown>,
): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), "nav-lifecycle-"));
  temporaryDirectories.push(directory);
  const filePath = path.join(directory, "lifecycle.json");
  await writeFile(filePath, JSON.stringify(body), "utf8");

  return filePath;
};

const lifecycleFor = (reportDigest: string): Lifecycle => ({
  schemaVersion: LIFECYCLE_SCHEMA_VERSION,
  reportDigest,
  producer: { name: "registry-scrape", version: "1.0.0" },
  observedAt: "2026-12-01T00:00:00Z",
  packagesExamined: [],
  records: [],
});

const writeReport = async (body: string): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), "nav-report-"));
  temporaryDirectories.push(directory);
  const filePath = path.join(directory, "report.json");
  await writeFile(filePath, body, "utf8");

  return filePath;
};

const snapshot = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  const described: string[] = [];

  for (const entry of entries) {
    const target = path.join(entry.parentPath, entry.name);
    const relative = path.relative(directory, target);

    if (entry.isDirectory()) {
      described.push(`${relative}/`);
      continue;
    }

    const stats = await stat(target);
    described.push(`${relative}:${stats.size}:${stats.mtimeMs}`);
  }

  return described.sort();
};

const addressOf = async (sink: Harness): Promise<string> => {
  try {
    await waitFor(
      () => sink.out.some((line) => line.includes("http://localhost")),
      "the address to be printed",
    );
  } catch (error) {
    throw new Error(
      `${(error as Error).message}\nstdout: ${sink.out.join("\n")}\nstderr: ${sink.err.join("\n")}`,
    );
  }

  return (
    sink.opened[0] ??
    sink.out.join("\n").match(/http:\/\/localhost:\d+/)?.[0] ??
    ""
  );
};

describe("run refusals carry the reason and the usage", () => {
  it("names the failing field when the JSON is not an audit report", async () => {
    const filePath = await writeReport(
      JSON.stringify({ auditReportVersion: 2, vulnerabilities: {} }),
    );
    const sink = harness();
    const code = await run(["--file", filePath], sink.io);

    expect(code).toBe(1);
    expect(sink.err.join("\n")).toContain("metadata");
    expect(sink.out.join("\n")).not.toContain("http://localhost");
  });

  it("names both the found and the supported report version", async () => {
    const filePath = await writeReport(
      JSON.stringify({
        auditReportVersion: 7,
        vulnerabilities: {},
        metadata: {},
      }),
    );
    const sink = harness();
    const code = await run(["--file", filePath], sink.io);

    expect(code).toBe(1);
    expect(sink.err.join("\n")).toContain("version 7");
    expect(sink.err.join("\n")).toContain("reads version 2");
  });
});

describe("run accepts a report that reports nothing", () => {
  it("serves a report with zero findings instead of refusing it", async () => {
    const sink = harness();
    const done = run(
      ["--file", fixturePath("valid-audit-report"), "--port", "0", "--no-open"],
      sink.io,
    );

    const address = await addressOf(sink);
    expect(address).toMatch(/^http:\/\/localhost:\d+$/);

    const response = await fetch(`${address}/report.json`);
    expect(response.status).toBe(200);

    const body = (await response.json()) as { findings: unknown[] };
    expect(body.findings).toEqual([]);

    sink.controller.abort();
    expect(await done).toBe(0);
  });
});

describe("run reports the port it actually bound", () => {
  it("prints an address that answers", async () => {
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    const response = await fetch(`${address}/`);

    expect(response.status).toBe(200);

    sink.controller.abort();
    await done;
  });
});

describe("a complete run leaves the asset directory untouched", () => {
  it("writes nothing to disk", async () => {
    const before = await snapshot(assets.directory);
    const sink = harness();
    const done = run(
      [
        "--file",
        fixturePath("few-vulnerabilities-audit-report"),
        "--port",
        "0",
        "--no-open",
      ],
      sink.io,
    );

    const address = await addressOf(sink);
    await fetch(`${address}/`);
    await fetch(`${address}/report.json`);
    await fetch(`${address}/assets/index-abc123.js`);
    await fetch(`${address}/missing.js`);

    sink.controller.abort();
    await done;

    expect(await snapshot(assets.directory)).toEqual(before);
  });
});

describe("an automatic run reads the project through a real child process", () => {
  it("serves the findings and writes no report file", async () => {
    const project = await mkdtemp(path.join(tmpdir(), "nav-project-"));
    temporaryDirectories.push(project);

    const text = await readFile(
      fixturePath("few-vulnerabilities-audit-report"),
      "utf8",
    );
    const script = `process.stdout.write(${JSON.stringify(text)});`;

    const before = await snapshot(project);
    const sink = harness(undefined, (cwd, signal) =>
      auditProject(cwd, signal, (directory, innerSignal) =>
        runProcess(
          { command: process.execPath, args: ["-e", script], shell: false },
          directory,
          innerSignal,
        ),
      ),
    );

    const done = run(["--port", "0", "--no-open"], {
      ...sink.io,
      cwd: project,
    });
    const address = await addressOf(sink);
    const response = await fetch(`${address}/report.json`);
    const body = (await response.json()) as { findings: unknown[] };

    expect(body.findings.length).toBeGreaterThan(0);

    sink.controller.abort();
    expect(await done).toBe(0);
    expect(await snapshot(project)).toEqual(before);
  });
});
