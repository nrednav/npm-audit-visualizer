import { parseArgs } from "node:util";
import type {
  AuditReport,
  Context,
  SourceDescriptor,
  Timestamps,
} from "@npm-audit-visualizer/contract";
import { type AuditResult, describeAuditFailure } from "./report/audit.js";
import { acquireComparison } from "./report/comparison.js";
import {
  bindContext,
  describeContextBindFailure,
  describeContextReadFailure,
  readContext,
} from "./report/context.js";
import { acquireExceptions, exceptionFindingsOf } from "./report/exceptions.js";
import { acquireLifecycle } from "./report/lifecycle.js";
import { buildPayload } from "./report/model.js";
import { evaluateOutcomes } from "./report/outcomes.js";
import { describeReadFailure, readReport } from "./report/read.js";
import { acquireResolvedTree } from "./report/resolved-tree.js";
import { sourceOfAudit, sourceOfFile } from "./report/source.js";
import { acquireVerification } from "./report/verification.js";
import { describeServeFailure, startServing } from "./serve/server.js";

export const DEFAULT_PORT = 1248;
export const PORT_ATTEMPTS = 10;

const USAGE = `npm-audit-visualizer — audit the current project and read the report in a local page

Usage
  npm-audit-visualizer [--file <report.json>] [--context <context.json>]
                      [--lifecycle <lifecycle.json>] [--exceptions <path>]
                      [--previous <report.json>] [--verification <path>]
                      [--tree <resolved-tree.json>]

Runs "npm audit --json" in the current directory, then serves the findings.

Options
  -f, --file <path>   Read a report written by "npm audit --json" instead of
                      running an audit in the current directory.
  -c, --context <path>
                      Read a context artifact that states what the audit
                      covered. It is admitted only when it names this report.
  -l, --lifecycle <path>
                      Read an optional lifecycle artifact of package deprecation
                      statements for this report. A failed artifact is named on
                      the page and the audit still renders.
  -x, --exceptions <path>
                      Read an optional exception artifact of accepted-risk
                      assertions. Canonical JSON is read from any name; a .nsprc
                      or audit-ci file name selects its adapter. A failed
                      artifact is named on the page and the audit still renders.
      --previous <path>
                      Read an optional previous audit report to compare with
                      this report. A missing or unreadable report is named on
                      the page and the audit still renders.
      --verification <path>
                      Read an optional verification artifact observed after a
                      remediation attempt. Each check stays separate. A missing
                      or unreadable artifact is named on the page and the audit
                      still renders.
  -t, --tree <path>   Read an optional resolved-tree artifact produced by
                      npm ls --all --json. It is bound to this report by digest
                      and shown separately from the audit-derived graph.
                      A missing or unreadable artifact is named on the page and
                      the audit still renders.
  -p, --port <number> First port to try, 0 for any free port. Default ${DEFAULT_PORT}.
      --no-open       Serve the page without opening a browser.
  -d, --debug         Print the stages the run goes through.
  -h, --help          Print this message.

The page is served from this machine only. Nothing is sent anywhere.`;

export type CliIo = {
  /** The caller's project directory. The entry module reads it from the process. */
  cwd: string;
  /** Where the built interface is served from. The entry module locates it. */
  assetsDir: string;
  /** Obtains a report from the caller's project when no file is given. */
  auditProject: (cwd: string, signal: AbortSignal) => Promise<AuditResult>;
  /** The clock that stamps payload build time, injected so tests can fix it. */
  now: () => Date;
  out: (line: string) => void;
  err: (line: string) => void;
  openSurface: (url: string) => void;
  signal: AbortSignal;
};

type Options = {
  file: string | null;
  context: string | null;
  lifecycle: string | null;
  exceptions: string | null;
  previous: string | null;
  verification: string | null;
  tree: string | null;
  port: number;
  open: boolean;
  debug: boolean;
};

type Intent =
  | { kind: "help" }
  | { kind: "run"; options: Options }
  | { kind: "refuse"; message: string };

const refuse = (message: string): Intent => ({ kind: "refuse", message });

const parsePort = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) {
    return null;
  }

  const port = Number(raw);

  return port >= 0 && port <= 65535 ? port : null;
};

const parse = (argv: string[]): Intent => {
  let values: {
    file?: string;
    context?: string;
    lifecycle?: string;
    exceptions?: string;
    previous?: string;
    verification?: string;
    tree?: string;
    port?: string;
    open?: boolean;
    "no-open"?: boolean;
    debug?: boolean;
    help?: boolean;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        file: { type: "string", short: "f" },
        context: { type: "string", short: "c" },
        lifecycle: { type: "string", short: "l" },
        exceptions: { type: "string", short: "x" },
        previous: { type: "string" },
        verification: { type: "string" },
        tree: { type: "string", short: "t" },
        port: { type: "string", short: "p" },
        open: { type: "boolean" },
        "no-open": { type: "boolean" },
        debug: { type: "boolean", short: "d" },
        help: { type: "boolean", short: "h" },
      },
    });

    values = parsed.values;
    positionals = parsed.positionals;
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }

  if (values.help === true) {
    return { kind: "help" };
  }

  if (positionals.length > 0) {
    return refuse(
      `Unexpected argument: ${positionals.join(" ")}. Pass a report with --file <path>, or run without arguments to audit the current directory.`,
    );
  }

  let port = DEFAULT_PORT;

  if (values.port !== undefined) {
    const parsed = parsePort(values.port);

    if (parsed === null) {
      return refuse(
        `Port must be a whole number from 0 to 65535. Received "${values.port}".`,
      );
    }

    port = parsed;
  }

  return {
    kind: "run",
    options: {
      file:
        values.file === undefined || values.file.trim() === ""
          ? null
          : values.file,
      context:
        values.context === undefined || values.context.trim() === ""
          ? null
          : values.context,
      lifecycle:
        values.lifecycle === undefined || values.lifecycle.trim() === ""
          ? null
          : values.lifecycle,
      exceptions:
        values.exceptions === undefined || values.exceptions.trim() === ""
          ? null
          : values.exceptions,
      previous:
        values.previous === undefined || values.previous.trim() === ""
          ? null
          : values.previous,
      verification:
        values.verification === undefined || values.verification.trim() === ""
          ? null
          : values.verification,
      tree:
        values.tree === undefined || values.tree.trim() === ""
          ? null
          : values.tree,
      port,
      open: values.open !== false && values["no-open"] !== true,
      debug: values.debug === true,
    },
  };
};

export const run = async (argv: string[], io: CliIo): Promise<number> => {
  const intent = parse(argv);

  if (intent.kind === "help") {
    io.out(USAGE);
    return 0;
  }

  if (intent.kind === "refuse") {
    io.err(intent.message);
    io.err("");
    io.err(USAGE);
    return 1;
  }

  const { options } = intent;
  let report: AuditReport;
  let sources: SourceDescriptor[];
  /** The bytes this run read or produced, which a context must name to be admitted. */
  let reportDigest: string;
  /** Only the automatic audit observes anything, so a file read leaves this unset. */
  let observedAt: Timestamps["observedAt"] | undefined;

  if (options.file === null) {
    if (options.debug) {
      io.out(`Auditing ${io.cwd}`);
    }

    const audited = await io.auditProject(io.cwd, io.signal);

    if (!audited.ok) {
      io.err(describeAuditFailure(audited.failure));

      return audited.failure.kind === "aborted" ? 130 : 1;
    }

    report = audited.report;
    reportDigest = audited.digest;
    sources = [sourceOfAudit(audited.digest)];
    observedAt = audited.observedAt;
  } else {
    if (options.debug) {
      io.out(`Reading ${options.file}`);
    }

    const read = await readReport(options.file);

    if (!read.ok) {
      io.err(describeReadFailure(read.failure));
      return 1;
    }

    report = read.report;
    reportDigest = read.digest;
    sources = [sourceOfFile(options.file, read.digest)];
  }

  let context: Context | null = null;

  if (options.context !== null) {
    if (options.debug) {
      io.out(`Reading ${options.context}`);
    }

    const admitted = await readContext(options.context);

    if (!admitted.ok) {
      io.err(describeContextReadFailure(admitted.failure));
      return 1;
    }

    const bound = bindContext(admitted.context, options.context, reportDigest);

    if (!bound.ok) {
      io.err(describeContextBindFailure(bound.failure));
      return 1;
    }

    context = bound.context;
  }

  if (options.lifecycle !== null && options.debug) {
    io.out(`Reading ${options.lifecycle}`);
  }

  const lifecycle = await acquireLifecycle(
    options.lifecycle,
    Object.entries(report.vulnerabilities).map(([id, vulnerability]) => ({
      id,
      name: vulnerability.name,
      range: vulnerability.range,
    })),
    reportDigest,
  );

  if (lifecycle.warning !== null) {
    io.err(lifecycle.warning);
  }

  if (options.exceptions !== null && options.debug) {
    io.out(`Reading ${options.exceptions}`);
  }

  const exceptions = await acquireExceptions(
    options.exceptions,
    exceptionFindingsOf(report),
    reportDigest,
    io.now(),
  );

  if (exceptions.warning !== null) {
    io.err(exceptions.warning);
  }

  if (options.previous !== null && options.debug) {
    io.out(`Reading ${options.previous}`);
  }

  const comparison = await acquireComparison(options.previous, report);

  if (comparison.warning !== null) {
    io.err(comparison.warning);
  }

  if (options.verification !== null && options.debug) {
    io.out(`Reading ${options.verification}`);
  }

  const verification = await acquireVerification(
    options.verification,
    reportDigest,
    comparison.previousDigest,
  );

  if (verification.warning !== null) {
    io.err(verification.warning);
  }

  if (options.tree !== null && options.debug) {
    io.out(`Reading ${options.tree}`);
  }

  const resolvedTree = await acquireResolvedTree(
    options.tree,
    Object.entries(report.vulnerabilities).map(([id, vulnerability]) => ({
      id,
      name: vulnerability.name,
      range: vulnerability.range,
    })),
    reportDigest,
  );

  if (resolvedTree.warning !== null) {
    io.err(resolvedTree.warning);
  }

  const outcomes = evaluateOutcomes({
    current: Object.entries(report.vulnerabilities).map(
      ([key, vulnerability]) => ({
        key,
        name: vulnerability.name,
      }),
    ),
    comparison: comparison.evidence,
    verification: verification.evidence,
    exceptions: exceptions.evidence,
  });

  const payload = buildPayload(report, sources, {
    observedAt: observedAt ?? {
      unknown: "the report was read from a file, so this tool observed nothing",
    },
    now: io.now,
    context,
    lifecycle: lifecycle.evidence,
    exceptions: exceptions.evidence,
    verification: verification.evidence,
    comparison: comparison.evidence,
    outcomes,
    resolvedTree: resolvedTree.evidence,
  });

  if (options.debug) {
    io.out(
      `Read ${payload.findings.length} findings and ${payload.graph.edges.length} relationships.`,
    );
  }

  const serving = await startServing({
    assetsDir: io.assetsDir,
    payload,
    port: options.port,
    attempts: PORT_ATTEMPTS,
    signal: io.signal,
  });

  if (!serving.ok) {
    io.err(describeServeFailure(serving.failure));

    return serving.failure.kind === "aborted" ? 130 : 1;
  }

  const url = `http://localhost:${serving.port}`;

  io.out(`Reading the audit report at ${url}`);
  io.out("Press Ctrl-C to stop.");

  if (options.open) {
    io.openSurface(url);
  }

  await serving.whenClosed;

  return 0;
};
