import {
  type ComparisonAvailable,
  type ComparisonEntry,
  type Finding,
  type OutcomeEntry,
  PAYLOAD_SCHEMA_VERSION,
  type Payload,
  PayloadSchema,
  VERIFICATION_SCHEMA_VERSION,
  type VerificationChecks,
  type VerificationEvidence,
} from "@npm-audit-visualizer/contract";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./app";

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("./hooks/use-payload.ts", () => ({
  usePayload: () => state.current,
}));

vi.mock("src/components/visualizer/vulnerability-graph", () => ({
  default: () => <div>graph panel</div>,
}));

const DIGEST = `sha256:${"a".repeat(64)}`;
const PREVIOUS_DIGEST = `sha256:${"b".repeat(64)}`;

const unknown = (reason = "the test omits it") => ({ unknown: reason });

const finding = (id: string): Finding => ({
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
});

const observation = {
  evidence: "npm ls showed the resolved package version.",
  source: "npm ls",
  observedAt: "2026-12-15T01:00:00Z",
};

const checks = (
  overrides: Partial<VerificationChecks> = {},
): VerificationChecks => ({
  resolvedTree: { state: "expected-version-only", ...observation },
  auditStatus: { state: "still-reported", ...observation },
  tests: { state: "pass", ...observation },
  diffScope: { state: "targeted", ...observation },
  operatorAttribution: {
    state: "absent",
    evidence: unknown("the operator supplied no attribution"),
    source: unknown("the operator supplied no attribution"),
    observedAt: unknown("the operator supplied no attribution"),
  },
  ...overrides,
});

const availableVerification = (
  checkOverrides: Partial<VerificationChecks> = {},
  createdAt = "2026-12-15T01:10:00Z",
): VerificationEvidence => ({
  status: "available",
  artifact: {
    schemaVersion: VERIFICATION_SCHEMA_VERSION,
    kind: "verification-evidence",
    producer: { name: "remediation-verifier", version: "1.0.0" },
    createdAt,
    subject: { kind: "report", digest: DIGEST },
    data: { checks: checks(checkOverrides) },
  },
});

const entry = (
  overrides: Partial<ComparisonEntry> & Pick<ComparisonEntry, "key">,
): ComparisonEntry => ({
  name: overrides.key,
  classification: "persistent",
  previous: {
    severity: "moderate",
    range: "^1.0.0",
    advisories: ["GHSA-AAAA-BBBB-CCCC"],
  },
  current: {
    severity: "moderate",
    range: "^1.0.0",
    advisories: ["GHSA-AAAA-BBBB-CCCC"],
  },
  flags: [],
  relatedKeys: [],
  ...overrides,
});

const availableComparison = (
  entries: ComparisonEntry[],
): ComparisonAvailable => ({
  status: "available",
  previousLabel: "previous.json",
  previousDigest: PREVIOUS_DIGEST,
  entries,
  counts: {
    new: entries.filter((item) => item.classification === "new").length,
    persistent: entries.filter((item) => item.classification === "persistent")
      .length,
    noLongerReported: entries.filter(
      (item) => item.classification === "no-longer-reported",
    ).length,
  },
  limitations: [
    "The audit reports do not state that both audits used the same severity threshold and dependency scope.",
    "No finding in this comparison is called fixed.",
  ],
});

const outcome = (
  key: string,
  label: OutcomeEntry["outcome"],
): OutcomeEntry => ({
  key,
  name: key,
  outcome: label,
  basis: `Basis for ${label}.`,
});

const payloadWith = (options: {
  verification?: Payload["verification"];
  comparison?: Payload["comparison"];
  outcomes?: Payload["outcomes"];
  findings?: Finding[];
}): Payload => {
  const findings = options.findings ?? [finding("alpha")];

  return PayloadSchema.parse({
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
    exceptions: null,
    verification: options.verification ?? null,
    comparison: options.comparison ?? null,
    outcomes: options.outcomes ?? [],
    resolvedTree: null,
    timestamps: {
      auditTime: unknown("npm audit --json states no creation time"),
      observedAt: unknown("nothing was observed"),
      builtAt: "2026-12-15T01:30:00.000Z",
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
};

const renderPayload = (payload: Payload) => {
  state.current = { status: "loaded", payload };
  return render(<App />);
};

beforeEach(() => {
  state.current = null;
});

describe("verification evidence presentation", () => {
  it("adds nothing to the provenance when no verification or previous report was supplied", () => {
    renderPayload(payloadWith({}));

    expect(
      screen.queryByRole("heading", { name: "Verification evidence" }),
    ).toBeNull();
    expect(screen.getAllByText("alpha").length).toBeGreaterThan(0);
  });

  it("shows each check with its state, evidence, source, and readable observation time", () => {
    renderPayload(
      payloadWith({
        verification: availableVerification(),
        outcomes: [outcome("alpha", "STILL_REPORTED")],
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Verification evidence" }),
    ).toBeTruthy();

    const checkGroup = screen.getByRole("group", { name: "Checks" });
    for (const [label, state] of [
      ["Resolved tree", "Expected version only"],
      ["Audit status", "Still reported"],
      ["Tests", "Pass"],
      ["Diff scope", "Targeted"],
      ["Operator attribution", "Absent"],
    ] as const) {
      expect(within(checkGroup).getByText(label)).toBeTruthy();
      expect(within(checkGroup).getByText(state)).toBeTruthy();
    }

    expect(
      within(checkGroup).getAllByText(
        "npm ls showed the resolved package version.",
      ),
    ).toHaveLength(4);
    expect(within(checkGroup).getAllByText(/Source: npm ls/)).toHaveLength(4);

    const times = checkGroup.querySelectorAll("time");
    expect(times).toHaveLength(4);
    expect(times[0]?.getAttribute("datetime")).toBe("2026-12-15T01:00:00Z");
    expect(times[0]?.getAttribute("title")).toBe("2026-12-15T01:00:00Z");
    expect(times[0]?.textContent).toBe("Dec 15, 2026, 01:00:00 UTC");

    const created = screen
      .getByText("Created")
      .parentElement?.querySelector("time");
    expect(created?.getAttribute("datetime")).toBe("2026-12-15T01:10:00Z");
    expect(created?.textContent).toBe("Dec 15, 2026, 01:10:00 UTC");

    const outcomeGroup = screen.getByRole("group", { name: "Outcomes" });
    expect(within(outcomeGroup).getByText("Still reported")).toBeTruthy();
    expect(within(outcomeGroup).getByText("1")).toBeTruthy();
    expect(
      within(outcomeGroup).getByText(
        /No outcome label claims the project is safe/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/No previous report was supplied/)).toBeTruthy();
  });

  it("marks a partial artifact incomplete rather than failed or safe", () => {
    renderPayload(
      payloadWith({
        verification: availableVerification({
          resolvedTree: {
            state: "unknown",
            evidence: unknown("the tree was not inspected"),
            source: unknown("no inspector ran"),
            observedAt: unknown("nothing was observed"),
          },
          tests: undefined,
        }),
        outcomes: [outcome("alpha", "VERIFICATION_INCOMPLETE")],
      }),
    );

    const checkGroup = screen.getByRole("group", { name: "Checks" });
    expect(within(checkGroup).getByText("Unknown")).toBeTruthy();
    expect(within(checkGroup).getByText("Not supplied")).toBeTruthy();
    expect(
      within(checkGroup).getByText(
        "This check was not supplied in the artifact.",
      ),
    ).toBeTruthy();

    const outcomeGroup = screen.getByRole("group", { name: "Outcomes" });
    expect(
      within(outcomeGroup).getByText("Verification incomplete"),
    ).toBeTruthy();
    expect(within(outcomeGroup).getByText("1")).toBeTruthy();

    const details = screen.getByRole("heading", {
      name: "Outcome details",
    }).parentElement;
    expect(details?.textContent).toContain("Verification incomplete");
    expect(details?.textContent).toContain(
      "Basis for VERIFICATION_INCOMPLETE.",
    );
  });

  it("names an unavailable verification artifact while the audit still renders", () => {
    renderPayload(
      payloadWith({
        verification: {
          status: "unavailable",
          artifactLabel: "verification.json",
          failure: {
            kind: "missing",
            detail: "No file exists at verification.json.",
          },
        },
      }),
    );

    expect(
      screen.getByText("Unavailable. No file exists at verification.json."),
    ).toBeTruthy();
    expect(screen.getAllByText("alpha").length).toBeGreaterThan(0);
    expect(screen.queryByRole("group", { name: "Outcomes" })).toBeNull();
  });

  it("shows before-and-after counts and lists only new, missing, or flagged findings", () => {
    renderPayload(
      payloadWith({
        comparison: availableComparison([
          entry({ key: "alpha", classification: "persistent" }),
          entry({
            key: "gone",
            classification: "no-longer-reported",
            current: null,
          }),
          entry({
            key: "fresh",
            classification: "new",
            previous: null,
          }),
          entry({
            key: "rescoped",
            classification: "persistent",
            previous: {
              severity: "moderate",
              range: "<1.0.0",
              advisories: ["GHSA-RRRR-RRRR-RRRR"],
            },
            current: {
              severity: "moderate",
              range: "<2.0.0",
              advisories: ["GHSA-RRRR-RRRR-RRRR"],
            },
            flags: ["range-changed"],
          }),
        ]),
        outcomes: [
          outcome("alpha", "STILL_REPORTED"),
          outcome("gone", "NO_LONGER_REPORTED"),
        ],
      }),
    );

    const comparison = screen.getByRole("region", { name: "Before and after" });
    expect(within(comparison).getAllByText("New").length).toBeGreaterThan(0);
    expect(
      within(comparison).getAllByText("Persistent").length,
    ).toBeGreaterThan(0);
    expect(
      within(comparison).getAllByText("No longer reported").length,
    ).toBeGreaterThan(0);
    expect(within(comparison).getAllByText("fresh").length).toBeGreaterThan(0);
    expect(within(comparison).getAllByText("gone").length).toBeGreaterThan(0);
    expect(within(comparison).getAllByText("rescoped").length).toBeGreaterThan(
      0,
    );
    expect(within(comparison).queryByText("alpha")).toBeNull();
    expect(
      within(comparison).getByText("Range changed from <1.0.0 to <2.0.0."),
    ).toBeTruthy();
    expect(
      within(comparison).getByText(/severity threshold and dependency scope/),
    ).toBeTruthy();
    expect(
      within(comparison).getByText(
        /No finding in this comparison is called fixed/,
      ),
    ).toBeTruthy();
  });

  it("shows a renamed or multi-advisory finding without merging the entries", () => {
    renderPayload(
      payloadWith({
        comparison: availableComparison([
          entry({
            key: "old-package",
            classification: "no-longer-reported",
            current: null,
            relatedKeys: ["new-package"],
            flags: ["advisory-identity-appears-elsewhere"],
          }),
          entry({
            key: "new-package",
            classification: "new",
            previous: null,
            current: {
              severity: "high",
              range: "<2.0.0",
              advisories: ["GHSA-AAAA-BBBB-CCCC", "GHSA-DDDD-EEEE-FFFF"],
            },
            relatedKeys: ["old-package"],
            flags: ["advisory-identity-appears-elsewhere"],
          }),
        ]),
      }),
    );

    const comparison = screen.getByRole("region", { name: "Before and after" });
    expect(
      within(comparison).getAllByText(
        "Same advisory identity appears under new-package.",
      ),
    ).toHaveLength(1);
    expect(
      within(comparison).getByText(
        "Same advisory identity appears under old-package.",
      ),
    ).toBeTruthy();
    expect(
      within(comparison).getByText("GHSA-AAAA-BBBB-CCCC, GHSA-DDDD-EEEE-FFFF"),
    ).toBeTruthy();
    expect(within(comparison).getByText("new-package")).toBeTruthy();
    expect(within(comparison).getByText("old-package")).toBeTruthy();
  });

  it("keeps an exception outcome distinct from a no-longer-reported outcome", () => {
    renderPayload(
      payloadWith({
        comparison: availableComparison([
          entry({ key: "alpha", classification: "persistent" }),
          entry({
            key: "gone",
            classification: "no-longer-reported",
            current: null,
          }),
        ]),
        outcomes: [
          outcome("alpha", "EXCEPTION_DOCUMENTED"),
          outcome("gone", "NO_LONGER_REPORTED"),
        ],
      }),
    );

    const outcomeGroup = screen.getByRole("group", { name: "Outcomes" });
    expect(within(outcomeGroup).getByText("Exception documented")).toBeTruthy();
    expect(within(outcomeGroup).getByText("No longer reported")).toBeTruthy();

    const details = screen.getByRole("heading", {
      name: "Outcome details",
    }).parentElement;
    expect(details?.textContent).toContain("Exception documented");
    expect(details?.textContent).toContain("alpha");
    expect(details?.textContent).not.toContain("NO_LONGER_REPORTED");

    const comparison = screen.getByRole("region", { name: "Before and after" });
    expect(
      within(comparison).getAllByText("No longer reported").length,
    ).toBeGreaterThanOrEqual(2);
    expect(within(comparison).getAllByText("gone").length).toBeGreaterThan(0);
  });

  it("names an unavailable previous report beside the audit", () => {
    renderPayload(
      payloadWith({
        comparison: {
          status: "unavailable",
          artifactLabel: "previous.json",
          failure: {
            kind: "not-a-report",
            detail: "previous.json is not an npm audit report.",
          },
        },
      }),
    );

    expect(
      screen.getByText(
        "Unavailable. previous.json is not an npm audit report.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByText("alpha").length).toBeGreaterThan(0);
  });
});
