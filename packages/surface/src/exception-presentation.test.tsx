import {
  EXCEPTION_SCHEMA_VERSION,
  type ExceptionAvailable,
  type ExceptionRecord,
  type ExceptionReview,
  type ExceptionUnavailable,
  type Finding,
  LIFECYCLE_SCHEMA_VERSION,
  type LifecycleAvailable,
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

const DIGEST = "sha256:" + "a".repeat(64);

const unknown = (reason = "the test omits it") => ({ unknown: reason });
const asserted = (value: string) => ({ origin: "asserted" as const, value });

const reported = (name: string, version: string) => ({
  state: "change-reported" as const,
  target: { name, version },
});

const finding = (id: string, overrides: Partial<Finding> = {}): Finding => ({
  id,
  name: id,
  severity: "moderate",
  direct: true,
  range: "^1.0.0",
  paths: [`node_modules/${id}`],
  via: [],
  effects: [],
  advisories: [],
  remediation: { state: "no-reported-change", target: null },
  ...overrides,
});

const record = (overrides: Partial<ExceptionRecord> = {}): ExceptionRecord => ({
  id: "EX-001",
  advisoryIds: ["GHSA-alpha-0001"],
  package: {
    name: "alpha",
    range: ">=1.0.0 <2.0.0",
    paths: ["node_modules/alpha"],
  },
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2027-01-01T00:00:00Z",
  owner: asserted("Security lead"),
  justification: asserted("Accepted while the dependency is replaced."),
  compensatingControls: [asserted("Authenticated route only.")],
  executionContext: asserted("Production runtime"),
  reachability: {
    state: "unreachable",
    evidence: "The affected parser is not called.",
    origin: "asserted",
  },
  reviewDate: "2026-12-01T00:00:00Z",
  source: {
    artifact: "risk-register.json",
    createdAt: "2026-01-01T00:00:00Z",
  },
  active: true,
  ...overrides,
});

const review = (overrides: Partial<ExceptionReview> = {}): ExceptionReview => ({
  index: 0,
  match: { state: "matched", findingId: "alpha" },
  state: "active",
  duplicate: false,
  renewed: false,
  expiry: { basis: "record", value: "2027-01-01T00:00:00Z" },
  reviewDate: { basis: "record", value: "2026-12-01T00:00:00Z" },
  ...overrides,
});

type AvailableOptions = {
  records?: ExceptionRecord[];
  reviews?: ExceptionReview[];
  findings?: Record<string, number[]>;
  evaluatedAt?: string;
  subject?: ExceptionAvailable["artifact"]["subject"];
  policy?: ExceptionAvailable["artifact"]["data"]["policy"];
};

const available = (options: AvailableOptions = {}): ExceptionAvailable => ({
  status: "available",
  evaluatedAt: options.evaluatedAt ?? "2026-11-26T03:30:00.000Z",
  artifact: {
    schemaVersion: EXCEPTION_SCHEMA_VERSION,
    kind: "exception-register",
    producer: { name: "risk-register", version: "1.0.0" },
    createdAt: "2026-01-01T00:00:00Z",
    subject: options.subject ?? { kind: "report", digest: DIGEST },
    data: {
      policy: options.policy ?? { expiryDays: 30, reviewIntervalDays: 10 },
      records: options.records ?? [record()],
      history: [],
    },
  },
  alignment: {
    findings: options.findings ?? { alpha: [0] },
    reviews: options.reviews ?? [review()],
  },
});

const unavailable: ExceptionUnavailable = {
  status: "unavailable",
  artifactLabel: "exceptions.json",
  failure: {
    kind: "missing",
    detail: "exceptions.json was not found at the supplied path.",
  },
};

const lifecycleForAlpha: LifecycleAvailable = {
  status: "available",
  artifact: {
    schemaVersion: LIFECYCLE_SCHEMA_VERSION,
    reportDigest: DIGEST,
    producer: { name: "registry-scrape", version: "1.0.0" },
    observedAt: "2026-11-28T00:00:00Z",
    packagesExamined: ["alpha"],
    records: [
      {
        name: "alpha",
        range: ">=1.0.0 <2.0.0",
        state: "deprecated" as const,
        message: "Use beta instead.",
        source: "https://registry.npmjs.org/alpha",
      },
    ],
  },
  alignment: {
    findings: { alpha: { state: "certain" as const, record: 0 } },
    unmatchedRecords: [],
  },
};

const payloadWith = (
  exceptions: ExceptionAvailable | ExceptionUnavailable | null,
  findings: Finding[],
): Payload =>
  PayloadSchema.parse({
    schemaVersion: PAYLOAD_SCHEMA_VERSION,
    sources: [
      {
        kind: "audit-report",
        producer: { name: "npm", version: unknown("npm states no version") },
        schemaVersion: "2",
        createdAt: unknown("npm states no creation time"),
        label: "report.json",
        digest: DIGEST,
      },
    ],
    context: null,
    lifecycle: null,
    exceptions,
    verification: null,
    comparison: null,
    outcomes: [],
    resolvedTree: null,
    timestamps: {
      auditTime: unknown("npm audit --json states no creation time"),
      observedAt: unknown("nothing was observed"),
      builtAt: "2026-11-26T03:30:00.000Z",
    },
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
        moderate: findings.length,
        high: 0,
        critical: 0,
        total: findings.length,
      },
      dependencies: {
        prod: findings.length,
        dev: 0,
        optional: 0,
        peer: 0,
        peerOptional: 0,
        total: findings.length,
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

const renderTable = (
  findings: Finding[],
  exceptions: ExceptionAvailable | ExceptionUnavailable | null,
  lifecycle: LifecycleAvailable | null = null,
) =>
  render(
    <TableComponent
      data={findings}
      totalCount={findings.length}
      lifecycle={lifecycle}
      exceptions={exceptions}
      resetKey="all"
      onResetAll={() => undefined}
    />,
  );

const firstEvidenceButton = (name: string) =>
  screen.getAllByRole("button", {
    name: new RegExp(`show evidence for ${name}`, "i"),
  })[0] as HTMLElement;

beforeEach(() => {
  state.current = {
    status: "loaded",
    payload: payloadWith(null, [finding("alpha")]),
  };
});

describe("exception presentation in the table", () => {
  it("adds an accepted row fact and full evidence without changing the reported fix", async () => {
    const user = userEvent.setup();
    renderTable([finding("alpha")], available());

    const row = screen
      .getAllByRole("row")
      .find((candidate) => candidate.textContent?.includes("alpha"));
    expect(row).toBeDefined();
    expect(
      within(row as HTMLElement).getByText("Exception accepted"),
    ).toBeVisible();
    expect(
      within(row as HTMLElement).getByText("No fix reported"),
    ).toBeVisible();

    await user.click(firstEvidenceButton("alpha"));

    expect(screen.getAllByText("Accepted (active)").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Accepted while the dependency is replaced./).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/(asserted)/).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Security lead (asserted)").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Authenticated route only. (asserted)").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Production runtime (asserted)").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText(
        "unreachable (origin: asserted); evidence: The affected parser is not called.",
      ).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("2027-01-01T00:00:00Z (stated by the record)").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("2026-12-01T00:00:00Z (stated by the record)").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("risk-register.json; created 2026-01-01T00:00:00Z")
        .length,
    ).toBeGreaterThan(0);
  });

  it("joins asserted controls as sentences without a semicolon", async () => {
    const user = userEvent.setup();
    const multi = record({
      compensatingControls: [
        asserted("Trusted input only."),
        asserted("Lockfile reviewed before release."),
        asserted("No public runtime exposure"),
      ],
    });

    renderTable(
      [finding("alpha")],
      available({
        records: [multi],
        findings: { alpha: [0] },
        reviews: [review()],
      }),
    );

    await user.click(firstEvidenceButton("alpha"));

    expect(
      screen.getAllByText(
        "Trusted input only. Lockfile reviewed before release. No public runtime exposure (asserted)",
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/input\.; Lockfile/)).toBeNull();
  });

  it("keeps expired, review-due, no-expiry, and disabled states visibly different", () => {
    const findings = [
      finding("alpha"),
      finding("beta"),
      finding("gamma"),
      finding("delta"),
    ];
    const records = [
      record({ id: "EX-ALPHA", advisoryIds: ["GHSA-alpha-0001"] }),
      record({ id: "EX-BETA", advisoryIds: ["GHSA-beta-0002"] }),
      record({ id: "EX-GAMMA", advisoryIds: ["GHSA-gamma-0003"] }),
      record({
        id: "EX-DELTA",
        advisoryIds: ["GHSA-delta-0004"],
        active: false,
      }),
    ];
    const reviews = [
      review({ index: 0, state: "expired" }),
      review({
        index: 1,
        match: { state: "matched", findingId: "beta" },
        state: "review-due",
      }),
      review({
        index: 2,
        match: { state: "matched", findingId: "gamma" },
        state: "no-expiry",
        expiry: {
          basis: "unknown",
          value: unknown("the register states no expiry"),
        },
      }),
      review({
        index: 3,
        match: { state: "matched", findingId: "delta" },
        state: "disabled",
      }),
    ];
    renderTable(
      findings,
      available({
        records,
        reviews,
        findings: { alpha: [0], beta: [1], gamma: [2], delta: [3] },
      }),
    );

    expect(screen.getAllByText("Exception expired").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Exception review due").length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getAllByText("Exception accepted, no expiry").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("Exception disabled").length).toBeGreaterThan(0);
    expect(screen.queryByText("Exception accepted")).toBeNull();
  });

  it("counts mixed states and shows duplicate and renewed flags", async () => {
    const user = userEvent.setup();
    const records = [
      record({ id: "EX-001", advisoryIds: ["GHSA-alpha-0001"] }),
      record({ id: "EX-002", advisoryIds: ["GHSA-alpha-0001"] }),
    ];
    const reviews = [
      review({ index: 0, duplicate: true }),
      review({ index: 1, duplicate: true, renewed: true }),
    ];
    renderTable(
      [finding("alpha")],
      available({ records, reviews, findings: { alpha: [0, 1] } }),
    );

    expect(
      screen.getAllByText("Exceptions: 2 accepted").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("duplicate entries · renewed from supplied history")
        .length,
    ).toBeGreaterThan(0);

    await user.click(firstEvidenceButton("alpha"));

    expect(
      screen.getAllByText("Duplicate entry in this snapshot").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Renewed from supplied history").length,
    ).toBeGreaterThan(0);
  });

  it("shows a lifecycle state and an exception state together without flattening either", () => {
    renderTable([finding("alpha")], available(), lifecycleForAlpha);

    const row = screen
      .getAllByRole("row")
      .find((candidate) => candidate.textContent?.includes("alpha"));
    expect(row).toBeDefined();
    expect(within(row as HTMLElement).getByText("Deprecated")).toBeVisible();
    expect(
      within(row as HTMLElement).getByText("Exception accepted"),
    ).toBeVisible();
  });

  it("makes no finding-level exception claim when evidence is absent, unavailable, or unmatched", () => {
    const { unmount } = renderTable([finding("alpha")], null);
    expect(screen.queryByText(/^Exception/)).toBeNull();
    unmount();

    const unavailableRender = renderTable([finding("alpha")], unavailable);
    expect(screen.queryByText(/^Exception/)).toBeNull();
    unavailableRender.unmount();

    renderTable(
      [finding("alpha")],
      available({
        records: [record()],
        reviews: [review({ match: { state: "unmatched" } })],
        findings: { alpha: [] },
      }),
    );
    expect(screen.queryByText(/^Exception/)).toBeNull();
  });
});

const visibleCount = (group: "Findings" | "Records", label: string) => {
  const region = screen.getByRole("group", { name: group });
  const term = within(region).getByText(label);
  expect(term.nextElementSibling).not.toBeNull();
  return term.nextElementSibling?.textContent ?? null;
};

describe("exception provenance and counts", () => {
  const findings = [
    finding("alpha"),
    finding("beta", { remediation: reported("beta", "2.0.0") }),
    finding("gamma"),
  ];

  const provenanceAvailable = () =>
    available({
      records: [
        record({
          id: "EX-ALPHA",
          advisoryIds: ["GHSA-alpha-0001"],
          justification: asserted("Accepted while the dependency is replaced."),
        }),
        record({
          id: "EX-BETA",
          advisoryIds: ["GHSA-beta-0002"],
          justification: asserted("Expired exception kept for the record."),
        }),
        record({
          id: "EX-UN",
          advisoryIds: ["GHSA-unmatched-0000"],
          package: {
            name: unknown("the register states no package"),
            range: unknown("the register states no range"),
            paths: unknown("the register states no path"),
          },
          justification: asserted("Awaiting the vendor patch."),
        }),
        record({
          id: "EX-AMB",
          advisoryIds: ["GHSA-ambiguous-0000"],
          package: {
            name: "alpha",
            range: unknown("the register states no range"),
            paths: unknown("the register states no path"),
          },
          justification: asserted("Review is pending."),
        }),
      ],
      reviews: [
        review({ index: 0, duplicate: true, renewed: true }),
        review({
          index: 1,
          match: { state: "matched", findingId: "beta" },
          state: "expired",
        }),
        review({
          index: 2,
          match: { state: "unmatched" },
          state: "unmatched",
        }),
        review({
          index: 3,
          match: {
            state: "ambiguous",
            candidateFindingIds: ["alpha", "beta"],
            reason: "multiple-findings",
          },
          state: "ambiguous",
        }),
      ],
      findings: { alpha: [0], beta: [1], gamma: [] },
    });

  const renderProvenance = (
    exceptions: ExceptionAvailable | ExceptionUnavailable | null,
    suppliedFindings: Finding[] = findings,
  ) =>
    render(
      <ReportContext
        findings={suppliedFindings}
        metadata={{
          vulnerabilities: {
            info: 0,
            low: 0,
            moderate: suppliedFindings.length,
            high: 0,
            critical: 0,
            total: suppliedFindings.length,
          },
          dependencies: {
            prod: suppliedFindings.length,
            dev: 0,
            optional: 0,
            peer: 0,
            peerOptional: 0,
            total: suppliedFindings.length,
          },
        }}
        sources={[
          {
            kind: "audit-report",
            producer: {
              name: "npm",
              version: unknown("npm states no version"),
            },
            schemaVersion: "2",
            createdAt: unknown("npm states no creation time"),
            label: "report.json",
            digest: DIGEST,
          },
        ]}
        context={null}
        exceptions={exceptions}
        timestamps={{
          auditTime: unknown("npm audit --json states no creation time"),
          observedAt: unknown("nothing was observed"),
          builtAt: "2026-11-26T03:30:00.000Z",
        }}
      />,
    );

  it("states scope, policy, evaluation instant, and separate finding counts", () => {
    renderProvenance(provenanceAvailable());

    expect(
      screen.getByRole("heading", { name: "Exception register" }),
    ).toBeVisible();
    expect(screen.getByText("records")).toHaveTextContent("4 records");
    expect(screen.getByText("This report")).toBeVisible();
    const evaluatedTerm = screen.getByText("Evaluated");
    const evaluated = within(
      evaluatedTerm.parentElement as HTMLElement,
    ).getByText("Nov 26, 2026, 03:30:00 UTC");
    expect(evaluated).toBeVisible();
    expect(evaluated).toHaveAttribute("datetime", "2026-11-26T03:30:00.000Z");
    expect(evaluated).toHaveAttribute("title", "2026-11-26T03:30:00.000Z");
    expect(
      screen.getByText(
        "Expires after 30 days from creation · Review every 10 days",
      ),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Attention" })).toBeVisible();
    expect(visibleCount("Findings", "In report")).toBe("3");
    expect(visibleCount("Findings", "Reported change")).toBe("1");
    expect(visibleCount("Findings", "In force")).toBe("1");
    expect(visibleCount("Findings", "Expired")).toBe("1");
    expect(visibleCount("Findings", "Review due")).toBe("0");
    expect(visibleCount("Findings", "Unresolved")).toBe("1");
    expect(
      screen.getByText(
        "No previous report was supplied, so no finding is counted as no longer reported.",
      ),
    ).toBeVisible();
    expect(visibleCount("Records", "Total")).toBe("4");
    expect(visibleCount("Records", "Active")).toBe("1");
    expect(visibleCount("Records", "Expired")).toBe("1");
    expect(visibleCount("Records", "Review due")).toBe("0");
    expect(visibleCount("Records", "No expiry")).toBe("0");
    expect(visibleCount("Records", "Disabled")).toBe("0");
    expect(visibleCount("Records", "Unmatched")).toBe("1");
    expect(visibleCount("Records", "Ambiguous")).toBe("1");
    expect(visibleCount("Records", "Duplicate")).toBe("1");
    expect(visibleCount("Records", "Renewed")).toBe("1");
  });

  it("names unmatched and ambiguous records with their own identities and reasons", () => {
    renderProvenance(provenanceAvailable());

    expect(screen.getByText("Unattached records")).toBeVisible();
    expect(screen.getByText("EX-UN")).toBeVisible();
    expect(screen.getByText("GHSA-unmatched-0000")).toBeVisible();
    expect(screen.getByText("Awaiting the vendor patch.")).toBeVisible();
    expect(screen.getByText("EX-AMB")).toBeVisible();
    expect(
      screen.getByText("GHSA-ambiguous-0000 / package alpha"),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Could apply to findings alpha, beta · multiple findings.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Review is pending.")).toBeVisible();
  });

  it("states project scope and an unknown project label without claiming report scope", () => {
    const project = available({
      subject: { kind: "project", label: "checkout-service" },
    });
    const first = renderProvenance(project);
    expect(
      screen.getByText("Project checkout-service, not this report alone"),
    ).toBeVisible();
    first.unmount();

    renderProvenance(
      available({
        subject: {
          kind: "project",
          label: unknown("the source states no project label"),
        },
      }),
    );
    expect(
      screen.getByText(
        "A project, not this report alone. Label not supplied (the source states no project label).",
      ),
    ).toBeVisible();
  });

  it("states when no policy is supplied and computes no default interval", () => {
    renderProvenance(
      available({
        policy: {
          expiryDays: unknown("the register states no expiry policy"),
          reviewIntervalDays: unknown("the register states no review policy"),
        },
      }),
    );

    expect(
      screen.getByText(
        "No expiry or review policy stated. No interval is assumed.",
      ),
    ).toBeVisible();
  });

  it("names unavailable evidence without supplying finding counts or coverage claims", () => {
    renderProvenance(unavailable);

    expect(
      screen.getByText(
        "Unavailable. exceptions.json was not found at the supplied path.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("In report")).toBeNull();
    expect(screen.queryByText("This report")).toBeNull();
  });

  it("makes no exception statement when no register was supplied", () => {
    renderProvenance(null);

    expect(screen.queryByText(/exception register/i)).toBeNull();
  });
});

describe("exception layout in the whole audit page", () => {
  it("shows exception provenance and row evidence while keeping the filter axis unchanged", async () => {
    const user = userEvent.setup();
    const findings = [
      finding("alpha"),
      finding("beta", { remediation: reported("beta", "2.0.0") }),
      finding("gamma"),
    ];
    const exceptions = available({
      records: [record()],
      reviews: [review()],
      findings: { alpha: [0], beta: [], gamma: [] },
    });
    state.current = {
      status: "loaded",
      payload: payloadWith(exceptions, findings),
    };
    render(<App />);

    expect(visibleCount("Findings", "In report")).toBe("3");
    expect(visibleCount("Findings", "Reported change")).toBe("1");
    expect(visibleCount("Findings", "In force")).toBe("1");
    expect(visibleCount("Findings", "Expired")).toBe("0");
    expect(visibleCount("Findings", "Review due")).toBe("0");
    expect(visibleCount("Findings", "Unresolved")).toBe("1");
    expect(screen.queryByRole("button", { name: /exception/i })).toBeNull();

    await user.click(firstEvidenceButton("alpha"));

    expect(screen.getAllByText("Accepted (active)").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Accepted while the dependency is replaced\./).length,
    ).toBeGreaterThan(0);
  });
});
