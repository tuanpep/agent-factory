import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "../../test/render";
import { SaveStatus } from "./save-status";
import { StickyActionBar, StickyActions } from "./sticky-actions";

describe("StickyActionBar", () => {
  it("renders a footer with action children", () => {
    const { container } = render(
      <StickyActionBar>
        <span>Unsaved changes</span>
        <button type="button">Save</button>
      </StickyActionBar>,
    );
    const footer = container.querySelector("footer");
    expect(footer).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("keeps the StickyActions compatibility name", () => {
    const { container } = render(
      <StickyActions>
        <button type="button">Save draft</button>
      </StickyActions>,
    );
    expect(container.querySelector("footer")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save draft" }),
    ).toBeInTheDocument();
  });
});

describe("SaveStatus", () => {
  it("announces dirty, saving and saved states as status", () => {
    const { rerender } = render(<SaveStatus state="dirty" />);
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");

    rerender(<SaveStatus state="saving" />);
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");

    rerender(<SaveStatus state="saved" />);
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("announces server errors as an alert with the error message", () => {
    render(<SaveStatus state="error" error="Version conflict" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Version conflict");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("falls back to the shared save failure copy", () => {
    render(<SaveStatus state="error" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save");
  });

  it("renders nothing when clean", () => {
    const { container } = render(<SaveStatus state="clean" />);
    expect(
      container.querySelector("[role='status'], [role='alert']"),
    ).toBeNull();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });
});
