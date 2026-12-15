import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type AuditReport,
  AuditReportSchema,
  CONTEXT_SCHEMA_VERSION,
  type Context,
  type Finding,
  PAYLOAD_SCHEMA_VERSION,
  type Payload,
  PayloadSchema,
  REMEDIATION_STATES,
  severityRank,
} from "@npm-audit-visualizer/contract";
import { describe, expect, it } from "vitest";
import { buildPayload } from "../../src/report/model.js";
import { sourceOfFile } from "../../src/report/source.js";

const readReport = (name: string): AuditReport => {
  const raw: unknown = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          `../../../contract/test/fixtures/${name}.json`,
          import.meta.url,
        ),
      ),
      "utf8",
    ),
  );

  return AuditReportSchema.parse(raw);
};

const ordered = readReport("few-vulnerabilities-audit-report");

/** A well-formed identity; the model tests are not about the value. */
const DIGEST = `sha256:${"2".repeat(64)}`;

/** The report-only tests are about findings, so they share one fixed source. */
const NOW = new Date("2026-11-26T03:30:00Z");

const payloadOf = (report: AuditReport, now: () => Date = () => NOW) =>
  buildPayload(report, [sourceOfFile("report.json", DIGEST)], {
    observedAt: { unknown: "nothing was observed" },
    now,
    context: null,
    lifecycle: null,
    exceptions: null,
    verification: null,
    comparison: null,
    outcomes: [],
    resolvedTree: null,
  });

const CONTEXT: Context = {
  schemaVersion: CONTEXT_SCHEMA_VERSION,
  reportDigest: DIGEST,
  producer: { name: "audit-context-writer", version: "0.3.0" },
  createdAt: { unknown: "the producer states no creation time" },
  auditTime: "2026-11-27T00:05:00Z",
  dependencyScope: "production",
  severityThreshold: "high",
  npmVersion: "11.21.3",
  nodeVersion: "26.15.0",
  projectLabel: "checkout-service",
};

const payloadWith = (context: Context): Payload =>
  buildPayload(ordered, [sourceOfFile("report.json", DIGEST)], {
    observedAt: { unknown: "nothing was observed" },
    now: () => NOW,
    context,
    lifecycle: null,
    exceptions: null,
    verification: null,
    comparison: null,
    outcomes: [],
    resolvedTree: null,
  });

describe("the remediation matrix", () => {
  const matrix = () => payloadOf(readReport("remediation-matrix-audit-report"));
  const stateOf = (payload: Payload, id: string) =>
    payload.findings.find((finding) => finding.id === id)?.remediation.state;
  const directOf = (payload: Payload, id: string) =>
    payload.findings.find((finding) => finding.id === id)?.direct;

  it("maps every shape npm states, and withholds a target whenever npm named none", () => {
    const payload = matrix();

    expect(stateOf(payload, "reported-direct")).toBe("change-reported");
    expect(stateOf(payload, "reported-transitive")).toBe("change-reported");
    expect(stateOf(payload, "major-direct")).toBe("major-change-reported");
    expect(stateOf(payload, "major-transitive")).toBe("major-change-reported");
    expect(stateOf(payload, "true-direct")).toBe("change-target-incomplete");
    expect(stateOf(payload, "true-transitive")).toBe(
      "change-target-incomplete",
    );
    expect(stateOf(payload, "empty-version")).toBe("change-target-incomplete");
    expect(stateOf(payload, "none-transitive")).toBe("no-reported-change");

    for (const finding of payload.findings) {
      const named =
        finding.remediation.state === "change-reported" ||
        finding.remediation.state === "major-change-reported";

      expect(finding.remediation.target === null).toBe(!named);
    }
  });

  it("keeps position independent of state across the matrix", () => {
    const payload = matrix();

    expect(directOf(payload, "reported-direct")).toBe(true);
    expect(directOf(payload, "reported-transitive")).toBe(false);
    expect(directOf(payload, "major-direct")).toBe(true);
    expect(directOf(payload, "major-transitive")).toBe(false);
    expect(directOf(payload, "true-direct")).toBe(true);
    expect(directOf(payload, "true-transitive")).toBe(false);
    expect(directOf(payload, "none-transitive")).toBe(false);
  });

  it("serves the committed payload the model builds, so the fixture cannot drift", () => {
    const committed: unknown = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(
            "../../../contract/test/fixtures/remediation-matrix-payload.json",
            import.meta.url,
          ),
        ),
        "utf8",
      ),
    );

    expect(committed).toEqual(matrix());
  });
});

describe("buildPayload takes the audit's time from the artifact that can state it", () => {
  it("keeps npm's silence when no context was supplied", () => {
    expect(payloadOf(ordered).timestamps.auditTime).toEqual({
      unknown: "npm audit --json states no creation time",
    });
  });

  it("uses the time the context states", () => {
    expect(payloadWith(CONTEXT).timestamps.auditTime).toBe(
      "2026-11-27T00:05:00Z",
    );
  });

  it("keeps the context's reason when the context does not know either", () => {
    const silent = {
      ...CONTEXT,
      auditTime: { unknown: "the producer did not record a finish time" },
    };

    expect(payloadWith(silent).timestamps.auditTime).toEqual({
      unknown: "the producer did not record a finish time",
    });
  });

  it("carries the artifact whole beside the resolved time, so both agree", () => {
    const payload = payloadWith(CONTEXT);

    expect(payload.context).toEqual(CONTEXT);
    expect(payload.timestamps.auditTime).toBe(CONTEXT.auditTime);
  });
});

describe("buildPayload", () => {
  it("presents every reported vulnerability and invents none", () => {
    const payload = payloadOf(ordered);
    const reported = new Set(Object.keys(ordered.vulnerabilities));
    const presented = new Set(payload.findings.map((finding) => finding.id));

    expect(presented).toEqual(reported);
    expect(payload.findings).toHaveLength(reported.size);
  });

  it("accepts a report with no vulnerabilities and produces no findings", () => {
    const payload = payloadOf(readReport("valid-audit-report"));

    expect(payload.findings).toEqual([]);
    expect(payload.graph.nodes).toEqual([]);
    expect(payload.graph.edges).toEqual([]);
  });

  it("orders findings by severity rank", () => {
    // The three-finding fixture is entirely `moderate`, so ordering over it
    // cannot fail. The wide fixture carries four distinct levels.
    const payload = payloadOf(readReport("many-vulnerabilities-audit-report"));
    const ranks = payload.findings.map((finding) =>
      severityRank(finding.severity),
    );
    const distinct = new Set(ranks);

    expect(distinct.size).toBeGreaterThan(1);

    for (let index = 1; index < ranks.length; index += 1) {
      expect(ranks[index - 1]).toBeGreaterThanOrEqual(ranks[index] as number);
    }
  });

  it("turns every introducing package into an edge and keeps its target reachable", () => {
    const payload = payloadOf(ordered);
    const nodeIds = new Set(payload.graph.nodes.map((node) => node.id));

    for (const [id, vulnerability] of Object.entries(ordered.vulnerabilities)) {
      for (const entry of vulnerability.via) {
        if (typeof entry !== "string") {
          continue;
        }

        expect(payload.graph.edges).toContainEqual({ from: id, to: entry });
        expect(nodeIds).toContain(entry);
      }
    }
  });

  it("draws no edge for an advisory, whose name is the vulnerable package", () => {
    const payload = payloadOf(ordered);
    const selfEdges = payload.graph.edges.filter(
      (edge) => edge.from === edge.to,
    );

    expect(selfEdges).toEqual([]);
  });

  it("reaches a package that has no finding of its own", () => {
    // No fixture contains such a package, so the state is built from one by
    // naming an introducer that the report does not report on.
    const withIntroducer = structuredClone(ordered);
    const nodemon = withIntroducer.vulnerabilities.nodemon;

    expect(nodemon).toBeDefined();

    if (nodemon === undefined) {
      return;
    }

    nodemon.via = [...nodemon.via, "unreported-introducer"];

    const payload = payloadOf(withIntroducer);
    const node = payload.graph.nodes.find(
      (candidate) => candidate.id === "unreported-introducer",
    );

    expect(node).toBeDefined();
    expect(node?.severity).toBeNull();
    expect(payload.graph.edges).toContainEqual({
      from: "nodemon",
      to: "unreported-introducer",
    });
  });

  it("marks a package reached only through a chain as carrying no finding", () => {
    const withIntroducer = structuredClone(ordered);
    const nodemon = withIntroducer.vulnerabilities.nodemon;

    if (nodemon === undefined) {
      return;
    }

    nodemon.via = [...nodemon.via, "unreported-introducer"];

    const payload = payloadOf(withIntroducer);
    const reportingIds = new Set(payload.findings.map((finding) => finding.id));
    const reachedOnly = payload.graph.nodes.filter(
      (node) => !reportingIds.has(node.id),
    );

    expect(reachedOnly.length).toBeGreaterThan(0);

    for (const node of reachedOnly) {
      expect(node.severity).toBeNull();
    }
  });

  it("offers a chain from a transitive finding to a directly installed one", () => {
    // C3: a reader must be able to walk from a finding to the package they can
    // actually act on. `effects` names the dependents, so the walk follows it.
    const payload = payloadOf(ordered);
    const byId = new Map(
      payload.findings.map((finding) => [finding.id, finding]),
    );

    for (const finding of payload.findings) {
      if (finding.direct) {
        continue;
      }

      const seen = new Set<string>([finding.id]);
      const queue = [...finding.effects];
      let reached: Finding | undefined;

      while (queue.length > 0 && reached === undefined) {
        const next = queue.shift();

        if (next === undefined || seen.has(next)) {
          continue;
        }

        seen.add(next);

        const candidate = byId.get(next);

        if (candidate === undefined) {
          continue;
        }

        if (candidate.direct) {
          reached = candidate;
          break;
        }

        queue.push(...candidate.effects);
      }

      expect(
        reached,
        `${finding.id} offers no chain to a directly installed package`,
      ).toBeDefined();
    }
  });

  it("derives identifiers from the report, not from iteration", () => {
    const payload = payloadOf(ordered);
    const reordered: AuditReport = {
      ...ordered,
      vulnerabilities: Object.fromEntries(
        Object.entries(ordered.vulnerabilities).reverse(),
      ),
    };
    const other = payloadOf(reordered);

    expect(other.findings.map((finding) => finding.id).sort()).toEqual(
      payload.findings.map((finding) => finding.id).sort(),
    );
    expect(other.graph.edges).toEqual(payload.graph.edges);
  });

  it("produces a payload the contract accepts", () => {
    const result = PayloadSchema.safeParse(payloadOf(ordered));

    expect(result.success).toBe(true);
  });

  it("stamps the payload with the contract's version", () => {
    expect(payloadOf(ordered).schemaVersion).toBe(PAYLOAD_SCHEMA_VERSION);
  });

  it("keeps every reported finding and the whole graph under a version stamp", () => {
    const payload = payloadOf(readReport("many-vulnerabilities-audit-report"));

    expect(payload.findings).toHaveLength(
      Object.keys(
        readReport("many-vulnerabilities-audit-report").vulnerabilities,
      ).length,
    );
    expect(payload.graph.nodes.length).toBeGreaterThanOrEqual(
      payload.findings.length,
    );
  });

  it("names all four times and keeps each in its own field", () => {
    const {
      timestamps,
      sources: [source],
    } = payloadOf(ordered);

    expect(Object.keys(timestamps as object).sort()).toEqual([
      "auditTime",
      "builtAt",
      "observedAt",
    ]);
    expect(source?.createdAt).toEqual({
      unknown: "npm audit --json states no creation time",
    });
  });

  it("never states an audit time, whatever the clock says", () => {
    const clock = () => new Date("2025-01-02T03:04:05Z");
    const { timestamps } = payloadOf(ordered, clock);

    expect(timestamps.auditTime).toEqual({
      unknown: "npm audit --json states no creation time",
    });
    expect(JSON.stringify(timestamps.auditTime)).not.toContain("2025");
    expect(timestamps.builtAt).toBe("2025-01-02T03:04:05.000Z");
  });

  it("stamps build time from the clock it was given, once per build", () => {
    let calls = 0;
    const clock = () => {
      calls += 1;
      return new Date(`2026-11-26T03:3${calls}:00Z`);
    };

    const first = payloadOf(ordered, clock).timestamps.builtAt;
    const second = payloadOf(ordered, clock).timestamps.builtAt;

    expect(first).toBe("2026-11-26T03:31:00.000Z");
    expect(second).toBe("2026-11-26T03:32:00.000Z");
  });

  it("keeps an unknown observation for a payload built without one", () => {
    const { timestamps } = payloadOf(ordered);

    expect(timestamps.observedAt).toEqual({ unknown: "nothing was observed" });
  });

  it("changes no finding, node, or edge when it states its times", () => {
    const payload = payloadOf(ordered);

    expect(payload.findings).toHaveLength(
      Object.keys(ordered.vulnerabilities).length,
    );
    expect(payload.graph.nodes.length).toBeGreaterThan(0);
    expect(payload.graph.edges.length).toBeGreaterThan(0);
  });

  it("states that the graph is derived from reported via relationships", () => {
    const { derivation } = payloadOf(ordered).graph;

    expect(derivation.origin).toBe("derived");
    expect(derivation.basis).toBe("audit-via");
    expect(derivation.note).toContain("via relationships npm reported");
    expect(derivation.note).toContain("not a complete dependency tree");
  });

  it("carries the descriptors it was given, in order", () => {
    const first = sourceOfFile("audit.json", DIGEST);
    const second = sourceOfFile("other.json", DIGEST);
    const payload = buildPayload(ordered, [first, second]);

    expect(payload.sources).toEqual([first, second]);
  });

  it("reports the artifact version and leaves the unstated fields unfilled", () => {
    const [descriptor] = payloadOf(ordered).sources;

    expect(descriptor).toEqual({
      kind: "audit-report",
      producer: {
        name: "npm",
        version: { unknown: "npm audit --json does not state the npm version" },
      },
      schemaVersion: String(ordered.auditReportVersion),
      createdAt: { unknown: "npm audit --json states no creation time" },
      label: "report.json",
      digest: DIGEST,
    });
  });

  it("reads npm's three input shapes as four states", () => {
    const payload = payloadOf(
      readReport("reported-change-shapes-audit-report"),
    );
    const remediationOf = (id: string) =>
      payload.findings.find((finding) => finding.id === id)?.remediation;

    expect(remediationOf("absent-change")).toEqual({
      state: "no-reported-change",
      target: null,
    });
    expect(remediationOf("false-change")).toEqual({
      state: "no-reported-change",
      target: null,
    });
    expect(remediationOf("true-change")).toEqual({
      state: "change-target-incomplete",
      target: null,
    });
    expect(remediationOf("named-change")).toEqual({
      state: "change-reported",
      target: { name: "semver", version: "7.5.2" },
    });
    expect(remediationOf("major-change")).toEqual({
      state: "major-change-reported",
      target: { name: "react-scripts", version: "5.0.1" },
    });
  });

  it("withholds a target npm left blank, even when the change is called major", () => {
    const payload = payloadOf(
      readReport("reported-change-shapes-audit-report"),
    );
    const remediationOf = (id: string) =>
      payload.findings.find((finding) => finding.id === id)?.remediation;

    expect(remediationOf("empty-name-change")).toEqual({
      state: "change-target-incomplete",
      target: null,
    });
    expect(remediationOf("empty-version-change")).toEqual({
      state: "change-target-incomplete",
      target: null,
    });
  });

  it("states one state per finding and a target only where a state names one", () => {
    const reports = [
      "one-vulnerability-audit-report",
      "few-vulnerabilities-audit-report",
      "many-vulnerabilities-audit-report",
      "reported-change-shapes-audit-report",
      "no-vulnerabilities-audit-report",
    ];

    for (const name of reports) {
      for (const finding of payloadOf(readReport(name)).findings) {
        expect(REMEDIATION_STATES).toContain(finding.remediation.state);

        const namesTarget =
          finding.remediation.state === "change-reported" ||
          finding.remediation.state === "major-change-reported";

        expect(finding.remediation.target === null).toBe(!namesTarget);
      }
    }
  });

  it("adds no field to a finding beyond the contract's declared shape", () => {
    const finding = payloadOf(readReport("many-vulnerabilities-audit-report"))
      .findings[0];

    expect(finding).toBeDefined();
    expect(Object.keys(finding as Finding).sort()).toEqual([
      "advisories",
      "direct",
      "effects",
      "id",
      "name",
      "paths",
      "range",
      "remediation",
      "severity",
      "via",
    ]);
  });
});

describe("committed payload fixture", () => {
  it("matches what the model produces from its source report", () => {
    const committed: unknown = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(
            "../../../contract/test/fixtures/parsed-report.json",
            import.meta.url,
          ),
        ),
        "utf8",
      ),
    );

    expect(committed).toEqual(payloadOf(ordered));
  });
});

describe("buildPayload leaves the report alone", () => {
  it("does not mutate its input", () => {
    const many = readReport("many-vulnerabilities-audit-report");
    const before = structuredClone(many);

    payloadOf(many);

    expect(many).toEqual(before);
  });

  it("builds the whole of a large report in one pass", () => {
    const many = readReport("many-vulnerabilities-audit-report");
    const started = performance.now();
    const payload = payloadOf(many);
    const elapsed = performance.now() - started;

    expect(payload.findings).toHaveLength(
      Object.keys(many.vulnerabilities).length,
    );
    expect(elapsed).toBeLessThan(250);
  });

  it("gives the same answer on a second call", () => {
    const many = readReport("many-vulnerabilities-audit-report");

    expect(payloadOf(many)).toEqual(payloadOf(many));
  });
});
