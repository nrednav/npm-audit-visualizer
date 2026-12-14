import type { DependencyScope, Unknown } from "@npm-audit-visualizer/contract";
import { PayloadSchema } from "@npm-audit-visualizer/contract";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import parsedReportFixture from "../../../contract/test/fixtures/parsed-report.json";
import AuditBriefing from "./audit-briefing";
import { TRIAGE_DEFAULT, TRIAGE_NO_ACTION } from "./guidance";
import {
  countBySeverity,
  countReport,
  type ReportCounts,
} from "./report-counts";

const payload = PayloadSchema.parse(parsedReportFixture);

const renderBriefing = (
  metadata = payload.metadata,
  fixableCount = 1,
  severityCounts = countBySeverity(payload.findings),
  scope: DependencyScope | Unknown | null = null,
) => {
  render(
    <AuditBriefing
      counts={countReport(payload.findings, metadata)}
      severityCounts={severityCounts}
      fixableCount={fixableCount}
      scope={scope}
    />,
  );
};

const NO_FINDINGS_COUNTS: ReportCounts = {
  findings: 0,
  advisories: 0,
  metadataTotal: 0,
  disagrees: false,
};

const NO_FINDINGS_SEVERITIES = {
  critical: 0,
  high: 0,
  moderate: 0,
  low: 0,
  info: 0,
};

const renderEmpty = (scope: DependencyScope | Unknown | null) =>
  render(
    <AuditBriefing
      counts={NO_FINDINGS_COUNTS}
      severityCounts={NO_FINDINGS_SEVERITIES}
      fixableCount={0}
      scope={scope}
    />,
  );

describe("AuditBriefing zero counts", () => {
  it("names the scope an empty report covered, so an empty scope is not an empty project", () => {
    renderEmpty("production");

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "This audit report lists no vulnerabilities among the production dependencies it covered.",
    );
  });

  it("keeps the plain claim when no artifact stated a scope", () => {
    const { unmount } = renderEmpty(null);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "This audit report lists no vulnerabilities.",
    );
    unmount();

    // An artifact that could not state its scope is not an artifact that stated
    // "all", so the page does not lend it a scope it never claimed.
    renderEmpty({ unknown: "the producer did not record a scope" });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "This audit report lists no vulnerabilities.",
    );
  });
});

describe("AuditBriefing", () => {
  it("counts the findings it was given and names the advisories as their own unit", () => {
    renderBriefing();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "3 findings reported.",
    );
    expect(screen.getByText(/carrying/i)).toHaveTextContent("1 advisory");
    expect(screen.queryByText(/metadata states/i)).toBeNull();
  });

  it("names a disagreement between npm's metadata and the findings it lists", () => {
    renderBriefing({
      ...payload.metadata,
      vulnerabilities: { ...payload.metadata.vulnerabilities, total: 5 },
    });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "3 findings reported.",
    );
    const reconciliation = screen.getByText(/metadata states/i);

    expect(reconciliation).toHaveTextContent("5");
    expect(reconciliation).toHaveTextContent("3");
  });

  it("advises the default order with its basis when a serious finding exists", () => {
    renderBriefing(payload.metadata, 1, {
      ...countBySeverity(payload.findings),
      critical: 2,
      moderate: 1,
    });

    expect(screen.getByText(TRIAGE_DEFAULT)).toBeVisible();
    expect(screen.queryByText(TRIAGE_NO_ACTION)).toBeNull();
  });

  it("advises the maintenance window when no serious finding exists", () => {
    renderBriefing();

    expect(screen.getByText(TRIAGE_NO_ACTION)).toBeVisible();
    expect(screen.queryByText(TRIAGE_DEFAULT)).toBeNull();
  });

  it("states the denominator of the reported-fix sentence in findings", () => {
    renderBriefing();

    expect(
      screen.getByText(/of .* findings carry a reported fix/i),
    ).toBeVisible();
  });
});
