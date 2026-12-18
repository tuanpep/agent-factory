import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import { ListPage } from "./list-page";

describe("ListPage", () => {
  it("renders the full-width frame with header, toolbar and content", () => {
    render(
      <ListPage
        title="Agents"
        actions={<button type="button">New agent</button>}
        toolbar={<span>Toolbar</span>}
        loading={false}
      >
        <p>Table body</p>
      </ListPage>,
    );
    expect(screen.getByRole("heading", { name: "Agents" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New agent" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Toolbar")).toBeInTheDocument();
    expect(screen.getByText("Table body")).toBeInTheDocument();
    expect(
      screen.getByText("Table body").closest("[data-page-width]"),
    ).toHaveAttribute("data-page-width", "full");
  });

  it("shows the loading and error states", () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <ListPage title="Agents" loading>
        <p>Body</p>
      </ListPage>,
    );
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();

    rerender(
      <ListPage title="Agents" loading error="Boom" onRetry={onRetry}>
        <p>Body</p>
      </ListPage>,
    );
    expect(screen.getByText("Boom")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("shows the filtered empty state with a clear action", () => {
    const onClearFilters = vi.fn();
    render(
      <ListPage
        title="Agents"
        loading={false}
        empty={{
          title: "No matching agents",
          tone: "filtered",
          onClearFilters,
        }}
      >
        <p>Body</p>
      </ListPage>,
    );
    expect(screen.getByText("No matching agents")).toBeInTheDocument();
    expect(screen.queryByText("Body")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });
});
