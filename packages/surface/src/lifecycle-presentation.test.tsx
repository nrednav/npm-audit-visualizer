import {
  type Finding,
  LIFECYCLE_SCHEMA_VERSION,
  type LifecycleAvailable,
  type LifecycleUnavailable,
  PAYLOAD_SCHEMA_VERSION,
  type Payload,
  PayloadSchema,
} from "@npm-audit-visualizer/contract";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./app";
import ReportContext from "./components/report-context";
import TableComponent from "./components/visualizer/vulnerability-table";

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("./hooks/use-payload.ts", () => ({
  usePayload: () => state.current,
}));

vi.mock("src/components/visualizer/vulnerability-graph", () => ({
  default: () => <div>graph panel</div>,
}));

const DIGEST = "sha256:" + "7".repeat(64);

const finding = (overrides: Partial<Finding>): Finding => ({
  id: "alpha",
  name: "alpha",
  severity: "moderate",
  direct: true,
  range: "^1.0.0",
  paths: ["node_modules/alpha"],
  via: [],
  effects: [],
  advisories: [],
  remediation: { state: "no-reported-change", target: null },
  ...overrides,
});

const reported = (name: string, version: string) => ({
  state: "change-reported" as const,
  target: { name, version },
});

const VERBATIM_MESSAGE =
  "Migrate to alpha@3.\nSecond line: run the codemod before upgrading.";

const findings: Finding[] = [
  finding({
    id: "alpha",
    range: "^1.0.0",
    severity: "moderate",
    remediation: reported("beta", "2.0.0"),
  }),
  finding({
    id: "beta",
    name: "beta",
    range: "^2.0.0",
    severity: "high",
    remediation: reported("beta", "3.0.0"),
  }),
  finding({
    id: "gamma",
    name: "gamma",
    range: "^0.1.0",
    severity: "low",
  }),
  finding({
    id: "delta",
    name: "delta",
    range: "^1.0.0",
    severity: "critical",
    remediation: reported("delta", "2.0.0"),
  }),
];

const lifecycleAvailable: LifecycleAvailable = {
  status: "available",
  artifact: {
    schemaVersion: LIFECYCLE_SCHEMA_VERSION,
    reportDigest: DIGEST,
    producer: { name: "registry-scrape", version: "1.0.0" },
    observedAt: "2026-11-28T00:00:00Z",
    packagesExamined: ["alpha", "beta", "delta", "omega"],
    records: [
      {
        name: "alpha",
        range: "^1.0.0",
        state: "deprecated" as const,
        message: VERBATIM_MESSAGE,
        source: "https://registry.npmjs.org/alpha",
        observedAt: "2026-11-30T00:00:00Z",
      },
      {
        name: "beta",
        range: ">=2.0.0 <3.0.0",
        state: "not-deprecated" as const,
        message: "Still maintained.",
        source: "https://registry.npmjs.org/beta",
      },
      {
        name: "delta",
        range: ">=1.2.0",
        state: "deprecated" as const,
        message: "Overlap note.",
        source: "https://registry.npmjs.org/delta",
      },
      {
        name: "omega",
        range: "^9.0.0",
        state: "deprecated" as const,
        message: "Unmatched notice verbatim.\nSecond line of notice.",
        source: "https://registry.npmjs.org/omega",
      },
    ],
  },
  alignment: {
    findings: {
      alpha: { state: "certain" as const, record: 0 },
      beta: { state: "certain" as const, record: 1 },
      gamma: { state: "none" as const, reason: "not-examined" as const },
      delta: {
        state: "ambiguous" as const,
        candidates: [2],
        reason: "range-overlap" as const,
      },
    },
    unmatchedRecords: [3],
  },
};

const lifecycleUnavailable: LifecycleUnavailable = {
  status: "unavailable",
  artifactLabel: "lifecycle.json",
  failure: {
    kind: "digest-mismatch" as const,
    detail:
      "lifecycle.json describes the audit report sha256:other, and this run's report is sha256:this.",
  },
};

const payloadWith = (lifecycle: Payload["lifecycle"]): Payload =>
  PayloadSchema.parse({
    schemaVersion: PAYLOAD_SCHEMA_VERSION,
    context: null,
    lifecycle,
    exceptions: null,
    verification: null,
    comparison: null,
    outcomes: [],
    resolvedTree: null,
    timestamps: {
      auditTime: { unknown: "npm audit --json states no creation time" },
      observedAt: { unknown: "nothing was observed" },
      builtAt: "2026-11-26T03:30:00.000Z",
    },
    sources: [
      {
        kind: "audit-report",
        producer: {
          name: "npm",
          version: { unknown: "npm states no version" },
        },
        schemaVersion: "2",
        createdAt: { unknown: "npm states no creation time" },
        label: "report.json",
        digest: DIGEST,
      },
    ],
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 1,
        moderate: 1,
        high: 1,
        critical: 1,
        total: 4,
      },
      dependencies: {
        prod: 4,
        dev: 0,
        optional: 0,
        peer: 0,
        peerOptional: 0,
        total: 4,
      },
    },
    findings,
    graph: {
      nodes: [],
      edges: [],
      derivation: {
        origin: "derived",
        basis: "audit-via",
        note: "derived from via",
      },
    },
  });

const renderTable = (lifecycle: Payload["lifecycle"]) =>
  render(
    <TableComponent
      data={findings}
      totalCount={findings.length}
      lifecycle={lifecycle}
      resetKey="all"
      onResetAll={() => undefined}
    />,
  );

describe("lifecycle presentation in the table", () => {
  it("shows deprecation and the reported fix together in one row", () => {
    renderTable(lifecycleAvailable);

    const row = screen
      .getAllByRole("row")
      .find((candidate) => candidate.textContent?.includes("alpha"));

    expect(row).toBeDefined();
    expect(within(row as HTMLElement).getByText("Deprecated")).toBeVisible();
    expect(within(row as HTMLElement).getByText("Reported fix")).toBeVisible();
  });

  it("never binds lifecycle words to severity colour tokens", () => {
    renderTable(lifecycleAvailable);

    const deprecated = screen.getAllByText("Deprecated")[0] as HTMLElement;

    expect(deprecated.getAttribute("data-severity")).toBeNull();
    expect(deprecated.className).not.toMatch(
      /text-(critical|high|moderate|low|info|teal)/,
    );
    expect(deprecated.className).not.toMatch(/severity/);
  });

  it("shows the publisher message verbatim, whole, with source and effective observation time", async () => {
    const user = userEvent.setup();
    renderTable(lifecycleAvailable);

    await user.click(
      screen.getAllByRole("button", {
        name: /show evidence for alpha/i,
      })[0] as HTMLElement,
    );

    const message = screen.getAllByText((_, element) => {
      return (
        element?.tagName === "P" && element.textContent === VERBATIM_MESSAGE
      );
    });

    expect(message.length).toBeGreaterThan(0);
    expect(message[0]?.className).toContain("whitespace-pre-wrap");
    expect(
      screen.getAllByText(/registry\.npmjs\.org\/alpha/).length,
    ).toBeGreaterThan(0);
    // The record override wins over the artifact observation time.
    expect(
      screen.getAllByText(/Observed 2026-11-30T00:00:00Z/).length,
    ).toBeGreaterThan(0);
  });

  it("keeps ambiguous findings unknown and lists every candidate record", async () => {
    const user = userEvent.setup();
    renderTable(lifecycleAvailable);

    await user.click(
      screen.getAllByRole("button", {
        name: /show evidence for delta/i,
      })[0] as HTMLElement,
    );

    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
    expect(screen.getAllByText("range overlap").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Overlap note\./).length).toBeGreaterThan(0);
  });

  it("keeps not-examined apart from an examined package with no record", () => {
    const lifecycle: LifecycleAvailable = {
      ...lifecycleAvailable,
      artifact: {
        ...lifecycleAvailable.artifact,
        packagesExamined: ["alpha", "beta", "gamma", "delta"],
      },
      alignment: {
        ...lifecycleAvailable.alignment,
        findings: {
          ...lifecycleAvailable.alignment.findings,
          gamma: { state: "none" as const, reason: "no-record" as const },
        },
      },
    };
    renderTable(lifecycle);

    expect(screen.getAllByText("no record").length).toBeGreaterThan(0);
  });

  it("shows Unknown with a qualifier for a package the artifact did not examine", () => {
    renderTable(lifecycleAvailable);

    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
    expect(screen.getAllByText("not examined").length).toBeGreaterThan(0);
  });

  it("adds no lifecycle fact to a row when the artifact failed, and never claims not deprecated", () => {
    renderTable(lifecycleUnavailable);

    expect(screen.queryByText("Unavailable")).toBeNull();
    expect(screen.queryByText("Unknown")).toBeNull();
    expect(screen.queryByText(/Not deprecated/)).toBeNull();
    expect(screen.queryByText("Deprecated")).toBeNull();
  });

  it("draws no lifecycle fact when no artifact was supplied", () => {
    renderTable(null);

    expect(screen.queryByText("Deprecated")).toBeNull();
    expect(screen.queryByText("Unknown")).toBeNull();
    expect(screen.queryByText("Unavailable")).toBeNull();
  });

  it("creates no age or freshness verdict when observation time is unknown", () => {
    const lifecycle: LifecycleAvailable = {
      ...lifecycleAvailable,
      artifact: {
        ...lifecycleAvailable.artifact,
        observedAt: { unknown: "the producer states no observation time" },
      },
      alignment: {
        ...lifecycleAvailable.alignment,
        findings: {
          ...lifecycleAvailable.alignment.findings,
          beta: { state: "certain" as const, record: 1 },
        },
      },
    };
    renderTable(lifecycle);

    expect(
      screen.queryByText(/since the lifecycle observation time/),
    ).toBeNull();
    expect(screen.queryByText(/\bstale\b/i)).toBeNull();
    expect(screen.queryByText(/\bcurrent\b/i)).toBeNull();
  });
});

describe("lifecycle provenance sentences", () => {
  const renderContext = (lifecycle: Payload["lifecycle"]) =>
    render(
      <ReportContext
        findings={findings}
        metadata={payloadWith(lifecycle).metadata}
        sources={payloadWith(lifecycle).sources}
        context={null}
        lifecycle={lifecycle}
        timestamps={payloadWith(lifecycle).timestamps}
      />,
    );

  it("states examined coverage, unknown coverage, ambiguity, and unmatched notices", () => {
    renderContext(lifecycleAvailable);

    expect(
      screen.getByText(/examined 4 packages and supplied 4 records/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /1 finding names a package this artifact did not examine/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/1 finding has an ambiguous lifecycle match/),
    ).toBeVisible();
    const unmatched = screen.getAllByText(
      (_, element) =>
        element?.tagName === "P" &&
        (element.textContent ?? "").includes(
          "Unmatched lifecycle record for omega",
        ),
    );
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]?.textContent).toBe(
      "Unmatched lifecycle record for omega (Deprecated, range ^9.0.0): Unmatched notice verbatim.\nSecond line of notice.",
    );
  });

  it("names the unavailable reason while supplying no coverage claim", () => {
    renderContext(lifecycleUnavailable);

    expect(
      screen.getByText(
        /Lifecycle evidence is unavailable\. lifecycle\.json describes/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/examined \d+ packages/)).toBeNull();
  });

  it("makes no lifecycle coverage claim when no artifact was supplied", () => {
    renderContext(null);

    expect(screen.queryByText(/lifecycle/i)).toBeNull();
  });

  it("states an unknown observation time with its reason and no age", () => {
    const lifecycle: LifecycleAvailable = {
      ...lifecycleAvailable,
      artifact: {
        ...lifecycleAvailable.artifact,
        observedAt: { unknown: "the producer states no observation time" },
      },
    };
    renderContext(lifecycle);

    expect(
      screen.getByText(
        /Lifecycle observation time not supplied \(the producer states no observation time\)\./,
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(/since the lifecycle observation time/),
    ).toBeNull();
  });

  it("states an empty artifact examined no packages and supplied no records", () => {
    const lifecycle: LifecycleAvailable = {
      status: "available",
      artifact: {
        ...lifecycleAvailable.artifact,
        packagesExamined: [],
        records: [],
      },
      alignment: {
        findings: {
          alpha: { state: "none" as const, reason: "not-examined" as const },
        },
        unmatchedRecords: [],
      },
    };
    renderContext(lifecycle);

    expect(
      screen.getByText(
        /The lifecycle artifact examined no packages and supplied no records\./,
      ),
    ).toBeVisible();
  });
});

describe("lifecycle axis in the explorer", () => {
  beforeEach(() => {
    state.current = {
      status: "loaded",
      payload: payloadWith(lifecycleAvailable),
    };
  });

  const rowNames = (): string[] =>
    screen
      .getAllByRole("rowheader")
      .slice(0, 4)
      .map((row) => row.textContent ?? "");

  it("offers the axis only when lifecycle evidence is available", () => {
    render(<App />);
    expect(
      screen.getByRole("button", { name: /^Deprecated with fix/i }),
    ).toBeVisible();
  });

  it("omits the axis when no artifact was supplied", () => {
    state.current = { status: "loaded", payload: payloadWith(null) };
    render(<App />);
    expect(
      screen.queryByRole("button", { name: /^Deprecated with fix/i }),
    ).toBeNull();
  });

  it("selects exactly findings that are deprecated and carry a reported fix", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(
      screen.getByRole("button", { name: /^Deprecated with fix/i }),
    );

    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent?.trim() === "1 of 4 findings",
      ),
    ).toBeVisible();
    expect(
      rowNames().filter((name) => name.includes("alpha")).length,
    ).toBeGreaterThan(0);
    expect(rowNames().some((name) => name.includes("beta"))).toBe(false);
    expect(rowNames().some((name) => name.includes("delta"))).toBe(false);
  });

  it("selects not deprecated and unknown exactly, and keeps severity totals unchanged", async () => {
    const user = userEvent.setup();
    render(<App />);

    const moderateBefore = screen.getByRole("button", {
      name: /^Moderate: 1 findings\./,
    });
    expect(moderateBefore).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Unknown/i }));

    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent?.trim() === "2 of 4 findings",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Critical: 1 findings\./ }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Moderate: 1 findings\./ }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Not deprecated/i }));
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent?.trim() === "1 of 4 findings",
      ),
    ).toBeVisible();
  });
});

describe("unavailable lifecycle beside the audit", () => {
  beforeEach(() => {
    state.current = {
      status: "loaded",
      payload: payloadWith(lifecycleUnavailable),
    };
  });

  it("names the reason while the briefing and severity counts still render", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", { name: /4 findings reported\./ }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Critical: 1 findings\./ }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Moderate: 1 findings\./ }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Lifecycle evidence is unavailable\. lifecycle\.json describes/,
      ),
    ).toBeVisible();
    expect(screen.getAllByRole("rowheader").length).toBeGreaterThan(0);
  });
});
