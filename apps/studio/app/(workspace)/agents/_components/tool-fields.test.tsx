import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import type { ToolDraft } from "../_lib/agent-form";
import { ToolFields } from "./tool-fields";

vi.setConfig({ testTimeout: 20000 });

const mocks = vi.hoisted(() => ({
  versions: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      versions: (...args: unknown[]) => mocks.versions(...args),
    },
  },
}));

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
    semver: "1.1.0",
    build: 2,
    publishedOperations: ["get_order", "create_order"],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
  }),
];

function version(build: number, semver: string): Toolbox.VersionSummary {
  return Toolbox.VersionSummary.parse({
    id: TOOLBOX_ID,
    version: build,
    semver,
    build,
    status: "published",
    hash: "a".repeat(64),
    note: null,
    revertedFrom: null,
    deprecatedAt: null,
    yankedAt: null,
    createdAt: STAMP,
    publishedAt: STAMP,
  });
}

const versions = [
  version(3, "1.0.1"),
  version(2, "1.1.0"),
  version(1, "1.0.0"),
];

beforeEach(() => {
  mocks.versions.mockReset().mockResolvedValue(versions);
});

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

it("expands a toolbox card, updates its pin, toggles discover and removes it", async () => {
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
  expect(screen.queryByRole("button", { name: "Use latest 1.1.0" })).toBeNull();

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(await screen.findByText("Resolves to 1.0.0")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use latest 1.1.0" }));
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ version: "1.1.0", tools: ["get_order"] }),
  ]);

  const discover = screen.getByRole("switch", {
    name: /Discover on demand/,
  });
  fireEvent.click(discover);
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ discover: true }),
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Remove Orders 1.1.0" }));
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

it("picks exact, patch and compatible ranges and shows the resolved version", async () => {
  const onChange = vi.fn();
  function PickerHarness() {
    const [value, setValue] = useState<ToolDraft[]>([
      {
        source: "toolbox",
        ref: TOOLBOX_ID,
        version: "1.0.0",
        tools: [],
      },
    ]);
    return (
      <ToolFields
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        servers={servers}
        toolboxes={toolboxes}
      />
    );
  }
  render(<PickerHarness />);
  fireEvent.click(screen.getByRole("button", { name: /^Orders 1.0.0/ }));
  expect(await screen.findByText("Resolves to 1.0.0")).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Version range" })).toHaveValue(
    "Exact",
  );

  fireEvent.click(screen.getByRole("combobox", { name: "Version range" }));
  fireEvent.click(await screen.findByText("Patch (~1.2)"));
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ version: "~1.0" }),
  ]);
  expect(await screen.findByText("Resolves to 1.0.1")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("combobox", { name: "Version range" }));
  fireEvent.click(await screen.findByText("Compatible (^1.2)"));
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ version: "^1.0" }),
  ]);
  expect(await screen.findByText("Resolves to 1.1.0")).toBeInTheDocument();
});
