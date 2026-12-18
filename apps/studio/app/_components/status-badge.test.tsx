import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "@/test/render";
import { StatusBadge, type StatusBadgeProps } from "./status-badge";

describe("StatusBadge", () => {
  it("shows readiness text with its colour", () => {
    render(<StatusBadge kind="readiness" value="broken" />);
    const badge = screen.getByText("Broken").closest("[data-status-color]");
    expect(badge).toHaveAttribute("data-status-color", "red");
  });

  const cases: [StatusBadgeProps, string, string][] = [
    [{ kind: "readiness", value: "ready" }, "Ready", "green"],
    [{ kind: "toolboxReview", value: "pending" }, "Pending review", "yellow"],
    [{ kind: "toolboxReview", value: "approved" }, "Approved", "green"],
    [{ kind: "toolboxReview", value: "rejected" }, "Rejected", "red"],
    [{ kind: "toolboxReview", value: "superseded" }, "Superseded", "gray"],
    [{ kind: "mcpReview", value: "approved" }, "Approved", "green"],
    [{ kind: "mcpReview", value: "changed" }, "Changed", "yellow"],
    [{ kind: "mcpReview", value: "pending" }, "Pending review", "orange"],
    [{ kind: "risk", value: "read" }, "Read", "blue"],
    [{ kind: "risk", value: "write" }, "Write", "orange"],
    [{ kind: "risk", value: "destructive" }, "Destructive", "red"],
    [{ kind: "permission", value: "allow" }, "Allow", "green"],
    [{ kind: "permission", value: "ask" }, "Ask", "yellow"],
    [{ kind: "permission", value: "deny" }, "Deny", "red"],
    [{ kind: "enabled", value: "enabled" }, "Enabled", "green"],
    [{ kind: "enabled", value: "disabled" }, "Disabled", "gray"],
    [{ kind: "projection", value: "published" }, "Published", "green"],
    [{ kind: "projection", value: "unpublished" }, "Unpublished", "gray"],
    [{ kind: "projection", value: "matches" }, "Matches published", "green"],
    [
      { kind: "projection", value: "different" },
      "Differs from published",
      "yellow",
    ],
  ];

  it.each(cases)("maps %j to text and colour %s", (props, label, color) => {
    render(<StatusBadge {...props} />);
    const badge = screen.getByText(label).closest("[data-status-color]");
    expect(badge).toHaveAttribute("data-status-color", color);
    expect(badge).toHaveAttribute("data-status-kind", props.kind);
    expect(badge).toHaveAttribute("data-status-value", props.value);
  });
});
