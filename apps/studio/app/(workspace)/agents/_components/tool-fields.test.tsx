import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import type { ToolDraft } from "../_lib/agent-form";
import { ToolFields } from "./tool-fields";

vi.setConfig({ testTimeout: 20000 });

const STAMP = "2026-01-01T00:00:00.000Z";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000008";

const servers = [
  Registry.Summary.parse({
    id: MCP_ID,
    kind: "mcp",
    name: "GitHub",
    category: "common",
    description: "",
    updatedAt: STAMP,
  }),
];

const toolboxes = [
  Toolbox.Summary.parse({
    id: TOOLBOX_ID,
    name: "Orders",
    description: "",
    category: "common",
    prefix: "orders",
    enabled: true,
    draftVersion: 3,
    publishedVersion: 2,
    publishedOperations: ["get_order", "create_order"],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
  }),
];

function Harness({
  initial,
  onChange,
}: {
  initial: ToolDraft[];
  onChange?: (value: ToolDraft[]) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ToolFields
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      servers={servers}
      toolboxes={toolboxes}
    />
  );
}

it("expands a toolbox card, updates its pin, toggles discover and removes it", () => {
  const onChange = vi.fn();
  render(
    <Harness
      onChange={onChange}
      initial={[
        {
          source: "toolbox",
          ref: TOOLBOX_ID,
          version: 1,
          tools: ["get_order"],
          discover: false,
        },
      ]}
    />,
  );

  expect(screen.getByText("Toolbox")).toBeInTheDocument();
  expect(screen.getByText("1 selected")).toBeInTheDocument();
  const toggle = screen.getByRole("button", { name: /^Orders v1/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: "Use latest v2" })).toBeNull();

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(screen.getByRole("button", { name: "Use latest v2" }));
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ version: 2, tools: ["get_order"] }),
  ]);

  const discover = screen.getByRole("switch", {
    name: /Discover on demand/,
  });
  fireEvent.click(discover);
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ discover: true }),
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Remove Orders v2" }));
  expect(onChange).toHaveBeenLastCalledWith([]);
  expect(
    screen.getByText("No tools yet — add an MCP server or published toolbox."),
  ).toBeInTheDocument();
});

it("shows MCP cards with all-tools coverage and a free tool list", () => {
  render(<Harness initial={[{ source: "mcp", ref: MCP_ID, tools: [] }]} />);

  expect(screen.getByText("MCP")).toBeInTheDocument();
  expect(screen.getByText("All tools")).toBeInTheDocument();
  const toggle = screen.getByRole("button", { name: /^GitHub/ });
  fireEvent.click(toggle);
  expect(
    screen.getByRole("combobox", { name: "Only these tools" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Remove GitHub" }),
  ).toBeInTheDocument();
});

it("adds an MCP server and a published toolbox pinned to its published version", async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} initial={[]} />);

  fireEvent.click(screen.getByRole("combobox", { name: "Add tool" }));
  fireEvent.click(await screen.findByText("GitHub"));
  expect(onChange).toHaveBeenLastCalledWith([
    { source: "mcp", ref: MCP_ID, tools: [] },
  ]);

  fireEvent.click(screen.getByRole("combobox", { name: "Add tool" }));
  fireEvent.click(await screen.findByText("Orders v2"));
  expect(onChange).toHaveBeenLastCalledWith([
    { source: "mcp", ref: MCP_ID, tools: [] },
    { source: "toolbox", ref: TOOLBOX_ID, version: 2, tools: [] },
  ]);
});
