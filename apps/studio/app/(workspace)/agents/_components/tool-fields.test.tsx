import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import type { ToolDraft } from "../_lib/agent-form";
import { ToolFields } from "./tool-fields";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  version: vi.fn(),
  versions: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      version: (...args: unknown[]) => mocks.version(...args),
      versions: (...args: unknown[]) => mocks.versions(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000008";

function versionDetail() {
  return Toolbox.VersionDetail.parse({
    id: TOOLBOX_ID,
    version: 2,
    semver: "1.1.0",
    build: 2,
    status: "published",
    hash: "a".repeat(64),
    note: null,
    revertedFrom: null,
    deprecatedAt: null,
    yankedAt: null,
    createdAt: STAMP,
    publishedAt: STAMP,
    tools: [],
    tests: [],
    references: [],
    spec: {
      name: "orders",
      prefix: "orders",
      auth: [
        {
          id: "orders_key",
          type: "apiKey",
          in: "header",
          name: "X-Api-Key",
          hosts: ["api.orders.example.com"],
          scheme: "https",
        },
        {
          id: "orders_client",
          type: "oauth2",
          flow: "clientCredentials",
          tokenUrl: "https://auth.orders.example.com/token",
          scopes: ["orders.read"],
          hosts: ["api.orders.example.com"],
          scheme: "https",
        },
      ],
      sources: [{ type: "api", baseUrl: "https://orders.example/api" }],
    },
  });
}

beforeEach(() => {
  clearClientCache();
  mocks.version.mockReset().mockResolvedValue(versionDetail());
});

afterEach(() => clearClientCache());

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
      toolboxes={toolboxes}
    />
  );
}

it("masks a draft toolbox the person cannot read", () => {
  const hiddenID = "tbx_01900000-0000-7000-8000-000000000099";
  render(
    <Harness
      initial={[
        {
          source: "toolbox",
          ref: hiddenID,
          version: 1,
          tools: ["secret_lookup"],
          discover: false,
        },
      ]}
    />,
  );
  expect(screen.getByText("Private toolbox")).toBeInTheDocument();
  expect(screen.queryByText(hiddenID)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Private toolbox/ }));
  expect(
    screen.getByText(
      "This toolbox is private. Its name, ID and tools stay hidden.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText(hiddenID)).toBeNull();
  expect(screen.queryByText("secret_lookup")).toBeNull();
  expect(mocks.versions).not.toHaveBeenCalled();
});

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
  expect(
    screen.getByRole("link", { name: "View Orders versions" }),
  ).toHaveAttribute("href", `/toolboxes/${TOOLBOX_ID}?tab=versions`);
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
    screen.getByText("No tools yet — add a published toolbox."),
  ).toBeInTheDocument();
});

it("keeps the toolbox versions link available when fields are read-only", () => {
  render(
    <ToolFields
      value={[{ source: "toolbox", ref: TOOLBOX_ID, version: 2, tools: [] }]}
      onChange={vi.fn()}
      toolboxes={toolboxes}
      disabled
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: /^Orders v2/ }));
  const link = screen.getByRole("link", { name: "View Orders versions" });
  expect(link).toHaveAttribute("href", `/toolboxes/${TOOLBOX_ID}?tab=versions`);
});

it("shows a per-scheme auth mode picker for a pinned toolbox version", async () => {
  const onChange = vi.fn();
  render(
    <Harness
      onChange={onChange}
      initial={[{ source: "toolbox", ref: TOOLBOX_ID, version: 2, tools: [] }]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: /^Orders v2/ }));
  const keyMode = await screen.findByRole("combobox", { name: "orders_key" });
  expect(keyMode).toHaveValue("Shared");
  fireEvent.click(keyMode);
  fireEvent.click(screen.getByText("Per user (shared fallback)"));
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({
      auth: { orders_key: "per-user-shared" },
    }),
  ]);
  expect(
    screen.getByText(
      "Shared fallback is used only for runs without a signed-in user.",
    ),
  ).toBeInTheDocument();

  const clientMode = screen.getByRole("combobox", { name: "orders_client" });
  expect(clientMode).toHaveValue("Shared");
  expect(
    screen.getByText(
      "Client-credentials schemes can only use a shared connection.",
    ),
  ).toBeInTheDocument();
  expect(mocks.version).toHaveBeenCalledWith(TOOLBOX_ID, 2);
});

it("shows legacy MCP cards by ID with all-tools coverage and a free tool list", () => {
  render(<Harness initial={[{ source: "mcp", ref: MCP_ID, tools: [] }]} />);

  expect(screen.getByText("MCP")).toBeInTheDocument();
  expect(screen.getByText("All tools")).toBeInTheDocument();
  const toggle = screen.getByRole("button", { name: new RegExp(`^${MCP_ID}`) });
  fireEvent.click(toggle);
  expect(
    screen.getByRole("combobox", { name: "Only these tools" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: `Remove ${MCP_ID}` }),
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
