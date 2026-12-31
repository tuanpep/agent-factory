import { AgentSpec } from "@xone/contracts/agent-spec";
import { Catalog } from "@xone/contracts/catalog";
import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { EmptyState } from "@/app/_components/empty-state";
import { clearClientCache } from "@/app/_lib/use-request";
import { OverviewPage } from "./overview-page";

const mocks = vi.hoisted(() => ({
  specs: vi.fn(),
  agents: vi.fn(),
  toolboxes: vi.fn(),
  registry: vi.fn(),
  catalog: vi.fn(),
  queue: vi.fn(),
  runs: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: {
      specs: (...args: unknown[]) => mocks.specs(...args),
      list: () => mocks.agents(),
    },
    toolbox: { list: (...args: unknown[]) => mocks.toolboxes(...args) },
    registry: { list: (...args: unknown[]) => mocks.registry(...args) },
    catalog: { tools: (...args: unknown[]) => mocks.catalog(...args) },
    review: { queue: (...args: unknown[]) => mocks.queue(...args) },
    run: {
      list: async () => ({ items: await mocks.runs(), nextCursor: null }),
    },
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
  return { spec: AgentSpec.Info.parse({ id, name }), errors, revision: 1 };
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

function tool(name: string, source: Catalog.Source): Catalog.Tool {
  return Catalog.Tool.parse({
    name,
    description: "",
    parameters: {},
    strict: false,
    source,
    version: 1,
    risk: "read",
    category: "common",
    pin: { sourceID: "src", toolName: name, definitionHash: "hash" },
    permission: { default: "allow", patterns: [] },
  });
}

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
  mocks.runs.mockReset().mockResolvedValue([]);
  mocks.specs
    .mockReset()
    .mockResolvedValue([
      agent(AGENT_ID, "broken-agent", [
        { path: ["tools", 0], message: "Missing toolbox" },
      ]),
      agent(HEALTHY_AGENT_ID, "ok-agent"),
    ]);
  mocks.agents
    .mockReset()
    .mockResolvedValue([agent(HEALTHY_AGENT_ID, "ok-agent").spec]);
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
    .mockResolvedValue([tool("orders_list", toolboxSource)]);
  mocks.queue.mockReset().mockResolvedValue([review]);
});

afterEach(() => clearClientCache());

it("shows only the contributor's own pending toolboxes without calling the queue", async () => {
  renderOverview(contributor);

  expect(
    await screen.findByRole("heading", { name: "Home" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("link", { name: /alice-pending/ }),
  ).toHaveAttribute("href", `/toolboxes/${TOOLBOX_ID}?tab=versions`);
  expect(screen.getByRole("link", { name: /draft-toolbox/ })).toHaveAttribute(
    "href",
    `/toolboxes/${DRAFT_ID}`,
  );
  expect(screen.queryByRole("link", { name: /bob-pending/ })).toBeNull();
  expect(screen.queryByText("admin-own-pending")).toBeNull();
  // Agent definitions are admin-only: no request, no broken category, no error.
  expect(mocks.specs).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Broken/ })).toBeNull();
  expect(screen.queryByRole("link", { name: "View broken agents" })).toBeNull();
  expect(screen.getByRole("region", { name: "Agents" })).toHaveTextContent("1");
  expect(
    screen.getByRole("link", { name: "View unpublished drafts" }),
  ).toHaveAttribute("href", "/toolboxes?published=unpublished");
  expect(
    screen.getByRole("link", { name: "View pending reviews" }),
  ).toHaveAttribute("href", "/toolboxes?review=pending");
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
    await screen.findByRole("link", { name: /alice-pending/ }),
  ).toBeInTheDocument();
  expect(mocks.queue).toHaveBeenCalledWith({ state: "pending" });
  expect(screen.getByRole("link", { name: /broken-agent/ })).toHaveAttribute(
    "href",
    `/agents/${AGENT_ID}`,
  );
  expect(screen.getByText("Alice")).toBeInTheDocument();
  expect(screen.getByText("Version 3")).toBeInTheDocument();
  expect(screen.queryByText("admin-own-pending")).toBeNull();
  expect(screen.getByRole("link", { name: "Review queue" })).toHaveAttribute(
    "href",
    "/admin/approvals",
  );
  expect(
    screen.getByRole("link", { name: "View broken agents" }),
  ).toHaveAttribute("href", "/agents?status=broken");
  expect(
    screen.getByRole("link", { name: "View unpublished drafts" }),
  ).toHaveAttribute("href", "/toolboxes?published=unpublished");
});

it("filters the attention queue without removing launch actions or unrelated panels", async () => {
  renderOverview(contributor);
  await screen.findByRole("link", { name: /draft-toolbox/ });
  fireEvent.click(await screen.findByRole("button", { name: "Review 1" }));
  expect(
    screen.queryByRole("link", { name: /draft-toolbox/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /alice-pending/ }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Recent runs" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "New toolbox" })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "All 2" }));
  expect(
    screen.getByRole("link", { name: /draft-toolbox/ }),
  ).toBeInTheDocument();
});

it("computes today's metrics and estimated spend from top-level run records", async () => {
  const createdAt = new Date().toISOString();
  const run = {
    createdAt,
    agent: "ok-agent",
    agentID: HEALTHY_AGENT_ID,
    parentRunID: null,
    status: "completed",
    toolCalls: 2,
    usage: { cost: 0.25 },
  };
  mocks.runs.mockResolvedValue([
    { ...run, id: "parent" },
    { ...run, id: "child", parentRunID: "parent" },
    { ...run, id: "failed", status: "failed", usage: { cost: 0.5 } },
  ]);
  renderOverview(contributor);
  expect(await screen.findByText("50%")).toBeInTheDocument();
  expect(screen.getByText("1 of 2 runs")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Runs today" })).toHaveTextContent(
    "2",
  );
  expect(
    screen.getByRole("region", { name: "Spend this month" }),
  ).toHaveTextContent("$0.75");
});

const failedRun = (id: string) => ({
  id,
  createdAt: new Date().toISOString(),
  agent: "ok-agent",
  agentID: HEALTHY_AGENT_ID,
  parentRunID: null,
  status: "failed",
  toolCalls: 0,
  usage: { cost: 0 },
});

function emptySources() {
  mocks.specs.mockResolvedValue([]);
  mocks.toolboxes.mockResolvedValue([]);
  mocks.queue.mockResolvedValue([]);
}

it.each([
  ["contributor", contributor],
  ["admin", admin],
])("puts failed runs first and links them for the %s", async (_role, user) => {
  mocks.runs.mockResolvedValue([failedRun("run_1")]);
  renderOverview(user);

  const link = await screen.findByRole("link", { name: /Failed.*ok-agent/ });
  expect(link).toHaveAttribute("href", "/audit/runs?run=run_1");
  const lists = screen.getAllByRole("list");
  expect(lists[0]).toContainElement(link);
  expect(
    screen.getByText("Failed runs from the last 7 days"),
  ).toBeInTheDocument();
});

it.each([
  ["contributor", contributor],
  ["admin", admin],
])("links recent runs and the run list for the %s", async (_role, user) => {
  mocks.runs.mockResolvedValue([failedRun("run_1")]);
  renderOverview(user);

  expect(await screen.findByRole("link", { name: "All runs" })).toHaveAttribute(
    "href",
    "/audit/runs",
  );
  expect(await screen.findByRole("link", { name: "ok-agent" })).toHaveAttribute(
    "href",
    "/audit/runs?run=run_1",
  );
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute(
    "href",
    "/registry",
  );
});

it("shows five failed runs until the failed filter is chosen", async () => {
  mocks.runs.mockResolvedValue(
    [1, 2, 3, 4, 5, 6, 7].map((n) => failedRun(`run_${n}`)),
  );
  renderOverview(contributor);
  const links = () =>
    screen.queryAllByRole("link", { name: /Failed.*ok-agent/ });

  fireEvent.click(await screen.findByRole("button", { name: "and 2 more" }));
  expect(links()).toHaveLength(7);
  expect(screen.getByRole("button", { name: "Failed 7" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("says all clear only when nothing failed to load or run", async () => {
  emptySources();
  renderOverview(admin);
  expect(
    await screen.findByText("Nothing needs attention here."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Success rate" }),
  ).toHaveTextContent("—");
});

it("says all clear to a contributor without asking for definitions", async () => {
  emptySources();
  renderOverview(contributor);
  expect(
    await screen.findByText("Nothing needs attention here."),
  ).toBeInTheDocument();
});

it("does not say all clear when the run list failed to load", async () => {
  emptySources();
  mocks.runs.mockRejectedValue(new Error("Runs offline"));
  renderOverview(admin);
  expect((await screen.findAllByText("Runs offline")).length).toBeGreaterThan(
    0,
  );
  await screen.findByRole("button", { name: "Draft 0" });
  expect(screen.queryByText("Nothing needs attention here.")).toBeNull();
});

it("does not say all clear under an empty filter while runs have failed", async () => {
  emptySources();
  mocks.runs.mockResolvedValue([failedRun("run_1")]);
  renderOverview(admin);
  fireEvent.click(await screen.findByRole("button", { name: "Broken 0" }));
  expect(screen.getByText("No items in this filter.")).toBeInTheDocument();
  expect(screen.queryByText("Nothing needs attention here.")).toBeNull();
});

it("keeps other modules working when one resource fails and retries it", async () => {
  mocks.registry
    .mockRejectedValueOnce(new Error("Registry offline"))
    .mockResolvedValueOnce([registryItem("pol_1", "policy-one")]);
  renderOverview(contributor);

  expect(await screen.findByText("Registry offline")).toBeInTheDocument();
  expect(
    await screen.findByRole("link", { name: /draft-toolbox/ }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /alice-pending/ }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(screen.queryByText("Registry offline")).not.toBeInTheDocument(),
  );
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
