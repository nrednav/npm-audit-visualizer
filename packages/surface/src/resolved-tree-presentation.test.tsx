import {
  type Finding,
  type FindingTreeAlignment,
  PAYLOAD_SCHEMA_VERSION,
  type Payload,
  PayloadSchema,
  type ResolvedTreeArtifact,
  ResolvedTreeArtifactSchema,
  type ResolvedTreeEvidence,
} from "@npm-audit-visualizer/contract";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import reference from "../../contract/test/fixtures/resolved-tree-reference-fixtures.json";
import App from "./app";

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("./hooks/use-payload.ts", () => ({
  usePayload: () => state.current,
}));

vi.mock("src/components/visualizer/vulnerability-graph", () => ({
  default: () => <div>graph panel</div>,
}));

const fixtures = (reference as { fixtures: Record<string, unknown> }).fixtures;

const fixture = (name: string): ResolvedTreeArtifact =>
  ResolvedTreeArtifactSchema.parse(fixtures[name]);

const DIGEST = `sha256:${"a".repeat(64)}`;

const unknown = (reason = "the test omits it") => ({ unknown: reason });

const finding = (
  id: string,
  name: string,
  range: string,
  target: string | null = null,
): Finding => ({
  id,
  name,
  severity: "high",
  direct: false,
  range,
  paths: [`node_modules/${name}`],
  via: [],
  effects: [],
  advisories: [],
  remediation:
    target === null
      ? { state: "no-reported-change", target: null }
      : { state: "change-reported", target: { name, version: target } },
});

const available = (
  artifact: ResolvedTreeArtifact,
  alignment: Record<string, FindingTreeAlignment>,
): ResolvedTreeEvidence => ({
  status: "available",
  artifact,
  alignment: { findings: alignment },
});

const payloadWith = (options: {
  findings: Finding[];
  resolvedTree?: Payload["resolvedTree"];
}): Payload =>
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
    exceptions: null,
    verification: null,
    comparison: null,
    outcomes: [],
    resolvedTree: options.resolvedTree ?? null,
    timestamps: {
      auditTime: unknown("npm audit --json states no creation time"),
      observedAt: unknown("nothing was observed"),
      builtAt: "2026-12-15T02:30:00.000Z",
    },
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
        moderate: 0,
        high: options.findings.length,
        critical: 0,
        total: options.findings.length,
      },
      dependencies: {
        prod: options.findings.length,
        dev: 0,
        optional: 0,
        peer: 0,
        peerOptional: 0,
        total: options.findings.length,
      },
    },
    findings: options.findings,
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

const renderPayload = (payload: Payload) => {
  state.current = { status: "loaded", payload };
  return render(<App />);
};

beforeEach(() => {
  state.current = null;
});

describe("resolved-tree presentation", () => {
  it("renders nothing when no resolved tree was supplied", () => {
    renderPayload(
      payloadWith({
        findings: [finding("F1", "left-pad", "<2.0.0")],
      }),
    );

    expect(screen.queryByRole("heading", { name: "Resolved tree" })).toBeNull();
    expect(screen.getAllByText("left-pad").length).toBeGreaterThan(0);
  });

  it("states a root version reason instead of inventing a version", () => {
    const tree: ResolvedTreeArtifact = {
      ...fixture("duplicate-version"),
      root: {
        id: "root",
        name: "duplicate-project",
        version: unknown("the collector did not record a root version"),
      },
    };
    renderPayload(
      payloadWith({
        findings: [finding("F1", "left-pad", "<2.0.0", "2.2.0")],
        resolvedTree: available(tree, {
          F1: {
            state: "aligned",
            instances: ["node_modules/app-a/node_modules/left-pad"],
            outsideRange: [],
          },
        }),
      }),
    );

    expect(
      screen.getByText(
        "duplicate-project, version not supplied (the collector did not record a root version)",
      ),
    ).toBeTruthy();
  });

  it("names an unavailable tree while the audit still renders", () => {
    renderPayload(
      payloadWith({
        findings: [finding("F1", "left-pad", "<2.0.0")],
        resolvedTree: {
          status: "unavailable",
          artifactLabel: "tree.json",
          failure: {
            kind: "digest-mismatch",
            detail:
              "tree.json describes the audit report sha256:other, and this run's report is sha256:this.",
          },
        },
      }),
    );

    expect(screen.getByRole("heading", { name: "Resolved tree" })).toBeTruthy();
    expect(
      screen.getByText(/Unavailable\. tree\.json describes the audit report/),
    ).toBeTruthy();
    expect(screen.getAllByText("left-pad").length).toBeGreaterThan(0);
  });

  it("shows a parent-scoped candidate without marking the other parent affected", () => {
    const tree = fixture("duplicate-version");
    renderPayload(
      payloadWith({
        findings: [finding("F1", "left-pad", "<2.0.0", "2.2.0")],
        resolvedTree: available(tree, {
          F1: {
            state: "aligned",
            instances: ["node_modules/app-a/node_modules/left-pad"],
            outsideRange: ["node_modules/app-b/node_modules/left-pad"],
          },
        }),
      }),
    );

    expect(
      screen.getByText(/A separate map from the audit-derived graph/),
    ).toBeTruthy();
    expect(screen.getByText("Root package")).toBeTruthy();
    expect(screen.getByText("duplicate-project@1.0.0")).toBeTruthy();
    expect(screen.getByText("Aligned")).toBeTruthy();
    expect(screen.getByText("Under parent app-a: left-pad")).toBeTruthy();
    expect(screen.queryByText("Under parent app-b: left-pad")).toBeNull();
    expect(
      screen.getAllByText(
        /left-pad@2\.0\.0 — node_modules\/app-b\/node_modules\/left-pad/,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Untouched same package").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Candidate scope, not a recommendation/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(/Peer constraints and runtime behavior remain unknown/),
    ).toBeTruthy();
  });

  it("shows both parent-scoped candidates when multiple parents are aligned", () => {
    const tree = fixture("duplicate-version");
    renderPayload(
      payloadWith({
        findings: [finding("F1", "left-pad", "<3.0.0")],
        resolvedTree: available(tree, {
          F1: {
            state: "aligned",
            instances: [
              "node_modules/app-a/node_modules/left-pad",
              "node_modules/app-b/node_modules/left-pad",
            ],
            outsideRange: [],
          },
        }),
      }),
    );

    expect(screen.getByText("Under parent app-a: left-pad")).toBeTruthy();
    expect(screen.getByText("Under parent app-b: left-pad")).toBeTruthy();
    expect(screen.getAllByText("Parent-scoped")).toHaveLength(2);
    expect(screen.getByText("Global: left-pad")).toBeTruthy();
  });

  it("keeps unmatched, ambiguous, and version-mismatched alignments visible at rest", () => {
    const tree = fixture("nested-workspace");
    renderPayload(
      payloadWith({
        findings: [
          finding("F1", "shared-lib", "^1.0.0", "1.3.0"),
          finding("F2", "nested-parent", ">=1.0.0 <2.0.0"),
          finding("F3", "absent-pkg", "^1.0.0"),
          finding("F4", "deep-lib", "not a range"),
        ],
        resolvedTree: available(tree, {
          F1: {
            state: "aligned",
            instances: ["packages/alpha/node_modules/shared-lib"],
            outsideRange: [],
          },
          F2: {
            state: "version-mismatched",
            instances: ["packages/beta/node_modules/nested-parent"],
          },
          F3: { state: "unmatched" },
          F4: {
            state: "ambiguous",
            candidates: [
              "packages/beta/node_modules/nested-parent/node_modules/deep-lib",
            ],
            reason: "range-unreadable",
          },
        }),
      }),
    );

    expect(screen.getAllByText("Unmatched").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Ambiguous").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Version mismatched").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "No package instance named absent-pkg is in the resolved tree.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Alignment is ambiguous because the finding range could not be read/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Tree instances exist but none falls inside >=1.0.0 <2.0.0/,
      ),
    ).toBeTruthy();
  });

  it("lets a keyboard user choose another aligned finding", () => {
    const tree = fixture("nested-workspace");
    renderPayload(
      payloadWith({
        findings: [
          finding("F1", "shared-lib", "^1.0.0", "1.3.0"),
          finding("F2", "deep-lib", "^0.4.0", "0.5.0"),
        ],
        resolvedTree: available(tree, {
          F1: {
            state: "aligned",
            instances: ["packages/alpha/node_modules/shared-lib"],
            outsideRange: [],
          },
          F2: {
            state: "aligned",
            instances: [
              "packages/beta/node_modules/nested-parent/node_modules/deep-lib",
            ],
            outsideRange: [],
          },
        }),
      }),
    );

    const select = screen.getByLabelText("Focused finding");
    expect(select).toBeTruthy();
    expect(
      screen.getByText("Under parent alpha-workspace: shared-lib"),
    ).toBeTruthy();
    fireEvent.change(select, { target: { value: "F2" } });
    expect(
      screen.getByText("Nested under beta-workspace > nested-parent: deep-lib"),
    ).toBeTruthy();
  });

  it("names reported tree problems and flagged instances", () => {
    const tree = fixture("missing");
    renderPayload(
      payloadWith({
        findings: [finding("F1", "missing-pkg", "^3.0.0")],
        resolvedTree: available(tree, {
          F1: {
            state: "ambiguous",
            candidates: ["node_modules/missing-pkg"],
            reason: "version-unknown",
          },
        }),
      }),
    );

    expect(screen.getByText("Reported tree problems")).toBeTruthy();
    expect(
      screen.getByText(
        "missing: missing-pkg@^3.0.0, required by sample-app@1.0.0",
      ),
    ).toBeTruthy();
    const flagged = screen.getAllByText("Flagged instances");
    expect(flagged.length).toBeGreaterThan(1);
    expect(
      flagged.some((label) =>
        label.parentElement?.textContent?.includes("missing"),
      ),
    ).toBe(true);
    expect(
      screen.getByText(
        /Alignment is ambiguous because an installed version was not stated/,
      ),
    ).toBeTruthy();
  });
});
