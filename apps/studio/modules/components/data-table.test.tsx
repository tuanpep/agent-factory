import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import { DataTable, type DataTableColumn } from "./data-table";

type Row = { id: string; name: string; role: string };

const rows: Row[] = [
  { id: "1", name: "An", role: "Admin" },
  { id: "2", name: "Binh", role: "Contributor" },
];

const columns: DataTableColumn<Row>[] = [
  { key: "name", header: "Name", render: (row) => row.name },
  { key: "role", header: "Role", render: (row) => row.role },
];

describe("DataTable", () => {
  it("renders a captioned table with column scopes and a labelled scroll region", () => {
    render(
      <DataTable
        caption="Users"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
      />,
    );
    const table = screen.getByRole("table", { name: "Users" });
    expect(table).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Scrollable Users table" }),
    ).toBeInTheDocument();
    for (const header of ["Name", "Role"]) {
      expect(
        screen.getByRole("columnheader", { name: header }),
      ).toHaveAttribute("scope", "col");
    }
    expect(within(table).getByText("Binh")).toBeInTheDocument();
  });

  it("accepts an aria-label instead of a caption", () => {
    render(
      <DataTable
        ariaLabel="Agents"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
      />,
    );
    expect(screen.getByRole("table", { name: "Agents" })).toBeInTheDocument();
  });

  it("shows skeleton rows while loading", () => {
    render(
      <DataTable
        caption="Users"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        loading
        skeletonRows={3}
      />,
    );
    const table = screen.getByRole("table", { name: "Users" });
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
  });

  it("shows empty content when there are no rows", () => {
    const { rerender } = render(
      <DataTable
        caption="Users"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        empty={<p>No users yet</p>}
      />,
    );
    expect(screen.getByText("No users yet")).toBeInTheDocument();

    rerender(
      <DataTable
        caption="Users"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
      />,
    );
    expect(screen.getByText("No items")).toBeInTheDocument();
  });

  it("shows the error with retry", () => {
    const onRetry = vi.fn();
    render(
      <DataTable
        caption="Users"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        error="Network failed"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    expect(screen.getByText("Network failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders optional pagination", () => {
    const onChange = vi.fn();
    render(
      <DataTable
        caption="Users"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        pagination={{ page: 1, pages: 3, onChange }}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Pagination" });
    fireEvent.click(within(nav).getByRole("button", { name: "2" }));
    expect(onChange).toHaveBeenCalledWith(2);
  });
});
