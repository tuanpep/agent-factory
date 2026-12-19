import { AgentSpec } from "@xone/contracts/agent-spec";
import { Catalog } from "@xone/contracts/catalog";
import type { McpReview } from "@xone/contracts/mcp-review";
import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { EmptyState } from "@/app/_components/empty-state";
import { invalidateEvent } from "@/app/_lib/keys";
import { clearClientCache } from "@/app/_lib/use-request";
import { OverviewPage } from "./overview-page";

const mocks = vi.hoisted(() => ({
  specs: vi.fn(),
  toolboxes: vi.fn(),
  registry: vi.fn(),
  catalog: vi.fn(),
  queue: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: { specs: (...args: unknown[]) => mocks.specs(...args) },
    toolbox: { list: (...args: unknown[]) => mocks.toolboxes(...args) },
    registry: { list: (...args: unknown[]) => mocks.registry(...args) },
    catalog: { tools: (...args: unknown[]) => mocks.catalog(...args) },
    review: { queue: (...args: unknown[]) => mocks.queue(...args) },
  },
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const HEALTHY_AGENT_ID = "agt_01900000-0000-7000-8000-000000000011";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const DRAFT_ID = "tbx_01900000-0000-7000-8000-000000000006";
const BOB_TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000012";
const ADMIN_TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000013";
const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000007";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000008";
const STAMP = "2026-01-01T00:00:00.000Z";

const contributor = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function agent(
  id: string,
  name: string,
  errors: AgentSpec.FieldError[] = [],
): AgentSpec.Detail {
  return { spec: AgentSpec.Info.parse({ id, name }), errors };
}

function toolbox(
  id: string,
  name: string,
  overrides: Partial<Toolbox.Summary> = {},
): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id,
    name,
    description: "",
    category: "common",
    prefix: "tools",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: ALICE_ID,
    ownerName: "Alice",
    reviewState: null,
    updatedAt: STAMP,
    ...overrides,
  });
}

function registryItem(id: string, name: string): Registry.Summary {
  return Registry.Summary.parse({
    id,
    kind: "prompt",
    name,
    category: "common",
    description: "",
    updatedAt: STAMP,
  });
}

function tool(
  name: string,
  source: Catalog.Source,
  state: McpReview.State = "approved",
): Catalog.Tool {
  return Catalog.Tool.parse({
    name,
    description: "",
    parameters: {},
    strict: false,
    source,
    version: source.type === "toolbox" ? 1 : null,
    risk: "read",
    category: "common",
    pin: { sourceID: "src", toolName: name, definitionHash: "hash" },
    review: {
      state,
      baselineHash: null,
      currentHash: "hash",
      reviewedAt: null,
    },
    permission: { default: "allow", patterns: [] },
  });
}

const mcpSource: Catalog.Source = {
  type: "mcp",
  mcpID: MCP_ID,
  mcpName: "GitHub",
  prefix: "gh",
  remoteName: "search",
};

const toolboxSource: Catalog.Source = {
  type: "toolbox",
  toolboxID: TOOLBOX_ID,
  toolboxVersion: 1,
  toolboxName: "Orders",
  sourceID: "orders",
};

const review: ToolboxReview.Record = ToolboxReview.Record.parse({
  id: REVIEW_ID,
  toolboxID: TOOLBOX_ID,
  version: 3,
  hash: "hash",
  submitterID: ALICE_ID,
  submitterName: "Alice",
  state: "pending",
  note: null,
  decisionNote: null,
  reviewerID: null,
  reviewerName: null,
  publishedVersion: null,
  createdAt: STAMP,
  decidedAt: null,
});

function renderOverview(user: typeof contributor | typeof admin) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <OverviewPage />
    </AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.specs
    .mockReset()
    .mockResolvedValue([
      agent(AGENT_ID, "broken-agent", [
        { path: ["tools", 0], message: "Missing toolbox" },
      ]),
      agent(HEALTHY_AGENT_ID, "ok-agent"),
    ]);
  mocks.toolboxes.mockReset().mockResolvedValue([
    toolbox(TOOLBOX_ID, "alice-pending", { reviewState: "pending" }),
    toolbox(DRAFT_ID, "draft-toolbox", { publishedVersion: null }),
    toolbox(BOB_TOOLBOX_ID, "bob-pending", {
      ownerID: BOB_ID,
      ownerName: "Bob",
      reviewState: "pending",
    }),
    toolbox(ADMIN_TOOLBOX_ID, "admin-own-pending", {
      ownerID: ADMIN_ID,
      ownerName: "Admin",
      reviewState: "pending",
    }),
  ]);
  mocks.registry
    .mockReset()
    .mockResolvedValue([
      registryItem("pol_1", "policy-one"),
      registryItem("pol_2", "policy-two"),
    ]);
  mocks.catalog
    .mockReset()
    .mockResolvedValue([
      tool("gh_changed", mcpSource, "changed"),
      tool("orders_list", toolboxSource, "approved"),
    ]);
  mocks.queue.mockReset().mockResolvedValue([review]);
});

afterEach(() => clearClientCache());

it("shows only the contributor's own pending toolboxes without calling the queue", async () => {
  renderOverview(contributor);

  expect(
    await screen.findByRole("heading", { name: "Overview" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("link", { name: "broken-agent" }),
  ).toHaveAttribute("href", `/agents/${AGENT_ID}`);
  expect(screen.getByRole("link", { name: "alice-pending" })).toHaveAttribute(
    "href",
    `/toolboxes/${TOOLBOX_ID}`,
  );
  expect(screen.getByRole("link", { name: "draft-toolbox" })).toHaveAttribute(
    "href",
    `/toolboxes/${DRAFT_ID}`,
  );
  expect(screen.getByRole("link", { name: "gh_changed" })).toHaveAttribute(
    "href",
    `/registry/${MCP_ID}`,
  );
  expect(screen.queryByRole("link", { name: "bob-pending" })).toBeNull();
  expect(screen.queryByText("admin-own-pending")).toBeNull();
  expect(screen.getByRole("link", { name: "New toolbox" })).toHaveAttribute(
    "href",
    "/toolboxes/new",
  );
  expect(screen.queryByRole("link", { name: "New agent" })).toBeNull();
  expect(mocks.queue).not.toHaveBeenCalled();
});

it("calls the review queue for admins and shows the New agent action", async () => {
  renderOverview(admin);

  expect(
    await screen.findByRole("link", { name: "New agent" }),
  ).toHaveAttribute("href", "/agents/new");
  expect(
    await screen.findByRole("link", { name: "alice-pending" }),
  ).toBeInTheDocument();
  expect(mocks.queue).toHaveBeenCalledWith({ state: "pending" });
  expect(screen.getByText("Alice")).toBeInTheDocument();
  expect(screen.getByText("Version 3")).toBeInTheDocument();
  expect(screen.queryByText("admin-own-pending")).toBeNull();
});

it("keeps other modules working when one resource fails and retries it", async () => {
  mocks.registry
    .mockRejectedValueOnce(new Error("Registry offline"))
    .mockResolvedValueOnce([registryItem("pol_1", "policy-one")]);
  renderOverview(contributor);

  expect(await screen.findByText("Registry offline")).toBeInTheDocument();
  expect(
    await screen.findByRole("link", { name: "broken-agent" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "alice-pending" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "gh_changed" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(screen.queryByText("Registry offline")).not.toBeInTheDocument(),
  );
});

it("updates the catalog module after a toolbox publish without a reload", async () => {
  renderOverview(contributor);
  await screen.findByRole("link", { name: "broken-agent" });
  const card = screen
    .getByRole("link", { name: "Open Catalog" })
    .closest("[class*='mantine-Card-root']");
  expect(card).not.toBeNull();
  expect(
    within(card as HTMLElement).getByRole("heading", { level: 2 }),
  ).toHaveTextContent("2");

  mocks.catalog.mockResolvedValue([
    tool("gh_changed", mcpSource, "changed"),
    tool("orders_list", toolboxSource, "approved"),
    tool("orders_create", toolboxSource, "approved"),
  ]);
  invalidateEvent("toolbox.published");

  await waitFor(() =>
    expect(
      within(card as HTMLElement).getByRole("heading", { level: 2 }),
    ).toHaveTextContent("3"),
  );
  expect(mocks.catalog).toHaveBeenCalledTimes(2);
});

it("renders shared component copy in the requested locale", () => {
  render(
    <EmptyState title="Empty" tone="filtered" onClearFilters={() => {}} />,
    { locale: "vi" },
  );
  expect(
    screen.getByRole("button", { name: "Xóa bộ lọc" }),
  ).toBeInTheDocument();
});
