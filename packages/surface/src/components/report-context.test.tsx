import {
  CONTEXT_SCHEMA_VERSION,
  type Context,
  type Payload,
} from "@npm-audit-visualizer/contract";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ReportContext from "./report-context";

const metadata: Payload["metadata"] = {
  vulnerabilities: {
    info: 0,
    low: 1,
    moderate: 2,
    high: 0,
    critical: 0,
    total: 3,
  },
  dependencies: {
    prod: 10,
    dev: 4,
    optional: 1,
    peer: 0,
    peerOptional: 0,
    total: 15,
  },
};

const timestamps: Payload["timestamps"] = {
  auditTime: { unknown: "npm audit --json states no creation time" },
  observedAt: { unknown: "the report was read from a file" },
  builtAt: "2026-11-26T03:30:00.000Z",
};

const reportSource: Payload["sources"][number] = {
  kind: "audit-report",
  producer: {
    name: "npm",
    version: { unknown: "npm audit --json does not state the npm version" },
  },
  schemaVersion: "2",
  createdAt: { unknown: "npm audit --json states no creation time" },
  label: "report.json",
  digest: `sha256:${"5".repeat(64)}`,
};

const context: Context = {
  schemaVersion: CONTEXT_SCHEMA_VERSION,
  reportDigest: reportSource.digest,
  producer: { name: "audit-context-writer", version: "0.3.0" },
  createdAt: { unknown: "the producer states no creation time" },
  auditTime: "2026-11-26T02:00:00.000Z",
  dependencyScope: "production",
  severityThreshold: "high",
  npmVersion: "11.21.3",
  nodeVersion: "26.15.0",
  projectLabel: "checkout-service",
};

const renderContext = (
  sources: Payload["sources"],
  times: Payload["timestamps"] = timestamps,
  supplied: Payload["context"] = null,
) =>
  render(
    <ReportContext
      findings={[]}
      metadata={metadata}
      sources={sources}
      context={supplied}
      timestamps={times}
    />,
  );

describe("ReportContext", () => {
  it("shows the source label and the scope counts", () => {
    renderContext([reportSource]);

    expect(screen.getByText("Report scope")).toBeVisible();
    expect(screen.getByText("report.json")).toBeVisible();
    expect(screen.getByText("15")).toBeVisible();
    expect(screen.getByText("Production")).toBeVisible();
  });

  it("titles the provenance field as its own region when there is provenance to show", () => {
    renderContext([reportSource]);

    expect(
      screen.getByRole("heading", { name: "Report provenance" }),
    ).toBeVisible();
    expect(
      screen.getByRole("region", { name: "Report provenance" }),
    ).toBeVisible();
  });

  it("names the reason the creation time is not supplied, instead of inventing one", () => {
    renderContext([reportSource]);

    expect(screen.getByText("Artifact created")).toBeVisible();
    expect(
      screen.getAllByText(
        "not supplied (npm audit --json states no creation time)",
      ).length,
    ).toBeGreaterThan(0);
    // The supplied build instant is shown in readable UTC, with no relative age.
    expect(screen.queryByText(/^\d{4}-\d{2}-\d{2}/)).toBeNull();
    const built = screen.getByText("Nov 26, 2026, 03:30:00 UTC");
    expect(built).toBeVisible();
    expect(built).toHaveAttribute("datetime", "2026-11-26T03:30:00.000Z");
    expect(built).toHaveAttribute("title", "2026-11-26T03:30:00.000Z");
    expect(screen.queryByText(/today|ago|just now/i)).toBeNull();
  });

  it("shows the payload's identity, shortened, with the whole value available", () => {
    renderContext([reportSource]);

    const shown = screen.getByText(/^sha256:[0-9a-f]{12}…$/);

    expect(shown).toBeVisible();
    expect(shown.getAttribute("title")).toBe(reportSource.digest);
    expect(shown.textContent?.length).toBeLessThan(reportSource.digest.length);
  });

  it("shows the digest it was given, not one it computed from what it has", () => {
    const other = `sha256:${"9".repeat(64)}`;

    renderContext([{ ...reportSource, digest: other }]);

    expect(screen.getByText(`sha256:${"9".repeat(12)}…`)).toBeVisible();
    expect(screen.queryByText(/^sha256:[0-9a-f]{12}…$/)).not.toBeNull();
  });

  it("states the producer version and its reason rather than a bare name", () => {
    renderContext([reportSource]);

    expect(
      screen.getByText(
        "npm (version not supplied: npm audit --json does not state the npm version)",
      ),
    ).toBeVisible();
  });

  it("shows a stated creation time and producer version when the artifact has them", () => {
    renderContext([
      {
        ...reportSource,
        producer: { name: "npm", version: "11.2.0" },
        createdAt: "2026-11-26T00:00:00Z",
      },
    ]);

    expect(screen.getByText("npm 11.2.0")).toBeVisible();
    const created = screen.getByText("Nov 26, 2026, 00:00:00 UTC");
    expect(created).toBeVisible();
    expect(created).toHaveAttribute("datetime", "2026-11-26T00:00:00Z");
    expect(screen.queryByText(/version not supplied/)).toBeNull();
  });

  it("renders the scope without a source row when no report source is described", () => {
    renderContext([]);

    expect(screen.getByText("Report scope")).toBeVisible();
    expect(screen.queryByText("Source")).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Report provenance" }),
    ).toBeNull();
  });
});

describe("ReportContext coverage", () => {
  const coverage = (candidate: Context) =>
    renderContext([reportSource], timestamps, candidate);

  it("claims no coverage at all when no context was supplied", () => {
    renderContext([reportSource]);

    expect(screen.queryByText(/^Audited:/)).toBeNull();
    expect(screen.queryByText("Project")).toBeNull();
    expect(screen.queryByText("Runtime")).toBeNull();
  });

  it("states what the audit covered, above the counts it bounds", () => {
    coverage(context);

    expect(
      screen.getByText(
        "Audited: production dependencies only, high and above (stated by the audit context).",
      ),
    ).toBeVisible();
  });

  it("says every level when the threshold was the whole roster", () => {
    coverage({ ...context, severityThreshold: "info" });

    expect(screen.getByText(/every severity level/)).toBeVisible();
  });

  it("shows the artifact's reason when it could not state the scope", () => {
    coverage({
      ...context,
      dependencyScope: { unknown: "the producer did not record a scope" },
      severityThreshold: { unknown: "the producer did not record a level" },
    });

    const line = screen.getByText(/^Audited:/).textContent ?? "";

    expect(line).toContain(
      "scope not supplied (the producer did not record a scope)",
    );
    expect(line).toContain(
      "severity threshold not supplied (the producer did not record a level)",
    );
  });

  it("keeps each runtime half's own statement, so one cannot cover the other", () => {
    coverage({
      ...context,
      nodeVersion: { unknown: "the producer recorded no Node version" },
    });

    expect(
      screen.getByText(
        "npm 11.21.3, Node not supplied (the producer recorded no Node version)",
      ),
    ).toBeVisible();
  });

  it("names the project, or names the reason it is unnamed", () => {
    const { unmount } = coverage(context);

    expect(screen.getByText("checkout-service")).toBeVisible();
    unmount();

    coverage({
      ...context,
      projectLabel: { unknown: "the producer recorded no project name" },
    });

    expect(
      screen.getByText("not supplied (the producer recorded no project name)"),
    ).toBeVisible();
  });
});

describe("ReportContext times", () => {
  it("names each time separately, so none can be read as another", () => {
    renderContext([reportSource]);

    for (const label of [
      "Artifact created",
      "Audit time",
      "Observed",
      "Payload built",
    ]) {
      expect(screen.getByText(label)).toBeVisible();
    }
  });

  it("states why a time is unknown instead of showing a plausible instant", () => {
    renderContext([reportSource]);

    // The artifact's creation time and the audit time are both unstated by npm,
    // so the same sentence appears beside two different labels.
    expect(
      screen.getAllByText(
        "not supplied (npm audit --json states no creation time)",
      ),
    ).toHaveLength(2);
    expect(
      screen.getByText("not supplied (the report was read from a file)"),
    ).toBeVisible();
  });

  it("shows the instant it was given, and no date it was not given", () => {
    renderContext([reportSource]);

    expect(screen.getByText("Nov 26, 2026, 03:30:00 UTC")).toBeVisible();
    // Neither the page's clock nor a relative age may appear.
    expect(screen.queryByText(/ago|just now|today|minutes?/i)).toBeNull();
    expect(screen.queryByText(/^\d{4}-\d{2}-\d{2}$/)).toBeNull();
  });

  it("dates the age from the supplied audit time and says so", () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T06:00:00.000Z") });

    try {
      renderContext([reportSource], {
        ...timestamps,
        auditTime: "2026-11-26T02:00:00.000Z",
      });

      expect(
        screen.getByText("4 hours since the supplied audit time"),
      ).toBeVisible();
      expect(screen.queryByText(/ago|today|just now/i)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the age out entirely while the audit time is unknown", () => {
    renderContext([reportSource]);

    expect(screen.queryByText(/since the supplied audit time/)).toBeNull();
  });

  it("shows a stated audit time when one is supplied, in its own field", () => {
    renderContext(
      [
        {
          ...reportSource,
          producer: { name: "npm", version: "11.2.0" },
          createdAt: "2026-11-25T01:00:00.000Z",
        },
      ],
      {
        auditTime: "2026-11-26T02:00:00.000Z",
        observedAt: "2026-11-26T03:00:00.000Z",
        builtAt: "2026-11-26T03:30:00.000Z",
      },
    );

    expect(screen.getByText("Nov 25, 2026, 01:00:00 UTC")).toBeVisible();
    expect(screen.getByText("Nov 26, 2026, 02:00:00 UTC")).toBeVisible();
    expect(screen.getByText("Nov 26, 2026, 03:00:00 UTC")).toBeVisible();
    expect(screen.getByText("Nov 26, 2026, 03:30:00 UTC")).toBeVisible();
    expect(screen.queryByText(/not supplied/)).toBeNull();
  });
});
