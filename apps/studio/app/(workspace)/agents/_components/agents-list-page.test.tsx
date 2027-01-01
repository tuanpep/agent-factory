import { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { AgentsListPage } from "./agents-list-page";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  searchParams: new URLSearchParams(),
  specs: vi.fn(),
  list: vi.fn(),
  remove: vi.fn(),
  records: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/agents",
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: {
      specs: (...args: unknown[]) => mocks.specs(...args),
      list: (...args: unknown[]) => mocks.list(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
      records: (...args: unknown[]) => mocks.records(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const READY_ID = "agt_01900000-0000-7000-8000-000000000004";
const BROKEN_ID = "agt_01900000-0000-7000-8000-000000000011";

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
  overrides: Record<string, unknown> = {},
  errors: AgentSpec.FieldError[] = [],
): AgentSpec.Detail {
  return {
    spec: AgentSpec.Info.parse({ id, name, ...overrides }),
    errors,
    revision: 1,
  };
}

const storedAgents = [
  agent(
    READY_ID,
    "orders-agent",
    {
      description: "Orders helper",
      category: "travel",
      mode: "primary",
      model: "gpt-4.1",
      tools: [{ mcp: "mcp_01900000-0000-7000-8000-000000000001" }],
    },
    [],
  ),
  agent(
    BROKEN_ID,
    "broken-agent",
    { description: "Missing toolbox", category: "finance", mode: "all" },
    [{ path: ["tools", 0], message: "Missing toolbox" }],
  ),
];

function renderList(user: typeof contributor | typeof admin) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <AgentsListPage />
    </AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.replace.mockReset();
  mocks.push.mockReset();
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.specs.mockReset().mockResolvedValue(storedAgents);
  mocks.records.mockReset().mockResolvedValue([]);
  mocks.searchParams = new URLSearchParams();
  mocks.list.mockReset().mockResolvedValue(
    storedAgents.map(({ spec }) => ({
      id: spec.id,
      name: spec.name,
      description: spec.description,
      mode: spec.mode,
      model: "gpt-4.1",
      tools: ["orders_get_order"],
    })),
  );
});

afterEach(() => clearClientCache());

it("lists agents with details, status badges and admin actions", async () => {
  renderList(admin);

  expect(
    await screen.findByRole("heading", { name: "Agents" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "New agent" })).toHaveAttribute(
    "href",
    "/agents/new",
  );
  const nameLink = await screen.findByRole("link", { name: "orders-agent" });
  expect(nameLink).toHaveAttribute("href", `/agents/${READY_ID}`);
  const row = within(nameLink.closest("tr")!);
  expect(row.getByText("Orders helper")).toBeInTheDocument();
  expect(row.getByText("gpt-4.1")).toBeInTheDocument();
  expect(row.getByText("1 tool")).toBeInTheDocument();
  expect(row.getByText("travel")).toBeInTheDocument();
  expect(row.getByText("Ready")).toBeInTheDocument();
  const brokenRow = within(
    (await screen.findByRole("link", { name: "broken-agent" })).closest("tr")!,
  );
  expect(brokenRow.getByText("Broken")).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: "Edit" })).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(2);
});

it("hides create, edit and delete actions from contributors", async () => {
  renderList(contributor);

  expect(
    await screen.findByRole("link", { name: "orders-agent" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New agent" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  // Definitions are admin-only: no request, so no permission error and no columns made from them.
  expect(mocks.specs).not.toHaveBeenCalled();
  expect(screen.queryByRole("columnheader", { name: "Status" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Status" })).toBeNull();
});

const member = (role: string, workspacesEnforced = true) => ({
  ...contributor,
  workspacesEnforced,
  workspaces: [{ id: "wsp_one", slug: "one", name: "One", role }],
});

it("lets a workspace builder create agents", async () => {
  renderList(member("builder"));

  expect(
    await screen.findByRole("link", { name: "orders-agent" }),
  ).toHaveAttribute("href", `/agents/${READY_ID}`);
  expect(screen.getByRole("link", { name: "New agent" })).toHaveAttribute(
    "href",
    "/agents/new",
  );
  expect(mocks.list).toHaveBeenCalledWith({ maintained: "true" });
  expect(mocks.specs).not.toHaveBeenCalled();
});

it("offers creation to a workspace builder in an empty workspace", async () => {
  mocks.list.mockResolvedValue([]);
  renderList(member("builder"));

  await waitFor(() =>
    expect(screen.getAllByRole("link", { name: "New agent" })).toHaveLength(2),
  );
});

it.each([
  ["a workspace viewer", member("viewer")],
  ["a contributor while isolation is off", member("builder", false)],
])("offers no creation to %s", async (_, user) => {
  renderList(user);

  expect(
    await screen.findByRole("link", { name: "orders-agent" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New agent" })).toBeNull();
  expect(mocks.specs).not.toHaveBeenCalled();
});

it("searches a contributor's agents from the URL", async () => {
  mocks.searchParams = new URLSearchParams("q=broken");
  renderList(contributor);

  expect(
    await screen.findByRole("link", { name: "broken-agent" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "orders-agent" })).toBeNull();
});

it("filters from URL params and clears filters", async () => {
  mocks.searchParams = new URLSearchParams("status=broken");
  renderList(admin);

  expect(
    await screen.findByRole("link", { name: "broken-agent" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "orders-agent" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("1 active");

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(mocks.replace).toHaveBeenCalledWith("/agents", { scroll: false });
});

it("shows a filtered empty state distinct from the global empty state", async () => {
  mocks.searchParams = new URLSearchParams("q=zzz");
  renderList(admin);

  expect(await screen.findByText("No matching agents")).toBeInTheDocument();
  expect(
    screen.getByText("Try a different search or filter."),
  ).toBeInTheDocument();
  const clears = screen.getAllByRole("button", { name: "Clear filters" });
  fireEvent.click(clears[clears.length - 1]!);
  expect(mocks.replace).toHaveBeenCalledWith("/agents", { scroll: false });
});

it("shows global empty actions only for admins", async () => {
  mocks.specs.mockResolvedValue([]);
  const view = renderList(admin);
  expect(await screen.findByText("No agents yet")).toBeInTheDocument();
  expect(
    screen.getAllByRole("link", { name: "New agent" }).length,
  ).toBeGreaterThan(0);
  view.unmount();
  clearClientCache();
  mocks.list.mockResolvedValue([]);
  renderList(contributor);
  expect(await screen.findByText("No agents yet")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New agent" })).toBeNull();
});

it("shows load errors and retries the request", async () => {
  mocks.specs
    .mockRejectedValueOnce(new Error("Agents offline"))
    .mockResolvedValueOnce(storedAgents);
  renderList(admin);

  expect(await screen.findByText("Agents offline")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("link", { name: "orders-agent" }),
  ).toBeInTheDocument();
});

it("confirms and removes an agent from the list", async () => {
  renderList(admin);

  const link = await screen.findByRole("link", { name: "orders-agent" });
  const row = within(link.closest("tr")!);
  fireEvent.click(row.getByRole("button", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete" });
  expect(dialog).toHaveTextContent(
    "Retire orders-agent? It can no longer run, and its name can be used again. Versions and approvals stay available to admins.",
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith(READY_ID));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

it("shows the import manifest action to admins and opens the dialog", async () => {
  renderList(admin);
  expect(
    await screen.findByRole("button", { name: "Import manifest" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Import manifest" }));
  expect(
    await screen.findByRole("dialog", { name: "Import agent manifest" }),
  ).toBeInTheDocument();
});

it("hides the import manifest action from contributors", async () => {
  renderList(contributor);
  expect(
    await screen.findByRole("link", { name: "orders-agent" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Import manifest" })).toBeNull();
});
