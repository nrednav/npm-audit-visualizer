import { PayloadSchema } from "@npm-audit-visualizer/contract";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import parsedReportFixture from "../../../contract/test/fixtures/parsed-report.json";
import SeverityLedger from "./severity-ledger";

const payload = PayloadSchema.parse(parsedReportFixture);

describe("SeverityLedger", () => {
  it("renders one filter control per severity level", () => {
    render(
      <SeverityLedger
        findings={payload.findings}
        selected={null}
        onSelect={() => undefined}
      />,
    );

    expect(screen.getByRole("button", { name: /critical/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /high/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /moderate/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /low/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /info/i })).toBeVisible();
  });

  it("states the number of findings its click will leave, not npm's metadata total", () => {
    render(
      <SeverityLedger
        findings={payload.findings}
        selected={null}
        onSelect={() => undefined}
      />,
    );

    expect(
      screen.getByRole("button", { name: /critical: 0 findings/i }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /moderate: 3 findings/i }),
    ).toBeVisible();
  });

  it("uses the singular when a level has one finding", () => {
    const one = {
      ...(payload.findings[0] as (typeof payload.findings)[number]),
      id: "one-low",
      severity: "low" as const,
    };

    render(
      <SeverityLedger
        findings={[one]}
        selected={null}
        onSelect={() => undefined}
      />,
    );

    expect(
      screen.getByRole("button", { name: /low: 1 finding\./i }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /low: 1 findings/i }),
    ).toBeNull();
  });

  it("keeps the report's numbers when a filter is on, so a filter never rewrites the audit", () => {
    const { unmount } = render(
      <SeverityLedger
        findings={payload.findings}
        selected={null}
        onSelect={() => undefined}
      />,
    );

    expect(
      screen.getByRole("button", { name: /moderate: 3 findings/i }),
    ).toBeVisible();
    unmount();

    render(
      <SeverityLedger
        findings={payload.findings}
        selected="moderate"
        onSelect={() => undefined}
      />,
    );

    // Selecting a level changes what the explorer draws, not what npm reported.
    expect(
      screen.getByRole("button", { name: /moderate: 3 findings/i }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /critical: 0 findings/i }),
    ).toBeVisible();
  });

  it("says what a zero means, because a level with none is not a level with nothing wrong", () => {
    render(
      <SeverityLedger
        findings={payload.findings}
        selected={null}
        onSelect={() => undefined}
      />,
    );

    expect(
      screen.getByText(/a zero means npm reported none at that level/i),
    ).toBeVisible();
  });

  it("reports the selected severity when a level is chosen", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    render(
      <SeverityLedger
        findings={payload.findings}
        selected={null}
        onSelect={onSelect}
      />,
    );

    await user.click(screen.getByRole("button", { name: /high/i }));

    expect(onSelect).toHaveBeenCalledWith("high");
  });

  it("marks the active level and offers a reset", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    render(
      <SeverityLedger
        findings={payload.findings}
        selected="moderate"
        onSelect={onSelect}
      />,
    );

    expect(screen.getByRole("button", { name: /moderate/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: /show all/i }));

    expect(onSelect).toHaveBeenCalledWith(null);
  });
});
