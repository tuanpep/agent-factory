import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import { ListToolbar } from "./list-toolbar";

describe("ListToolbar", () => {
  it("debounces search changes", async () => {
    const onSearchChange = vi.fn();
    render(
      <ListToolbar
        searchLabel="Search agents"
        onSearchChange={onSearchChange}
        searchDebounceMs={30}
      />,
    );
    const field = screen.getByLabelText("Search agents");
    expect(onSearchChange).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "agents" } });
    expect(onSearchChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onSearchChange).toHaveBeenCalledWith("agents"));
    expect(onSearchChange).toHaveBeenCalledTimes(1);
  });

  it("shows the active count, filters and clears search and filters", () => {
    const onSearchChange = vi.fn();
    const onClear = vi.fn();
    render(
      <ListToolbar
        searchLabel="Search agents"
        searchValue="abc"
        onSearchChange={onSearchChange}
        filters={<span>Status filter</span>}
        activeCount={2}
        onClear={onClear}
      />,
    );
    expect(screen.getByText("Status filter")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("2 active");
    const clear = screen.getByRole("button", { name: "Clear filters" });
    fireEvent.click(clear);
    expect(onSearchChange).toHaveBeenCalledWith("");
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Search agents")).toHaveValue("");
  });

  it("hides the clear button without active filters or search text", () => {
    render(<ListToolbar searchLabel="Search" onClear={() => {}} />);
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
