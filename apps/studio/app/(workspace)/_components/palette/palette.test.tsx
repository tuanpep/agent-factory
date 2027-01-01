import { AgentSpec } from "@xone/contracts/agent-spec";
import { Catalog } from "@xone/contracts/catalog";
import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { CommandPalette } from "./palette";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  specs: vi.fn(),
  agents: vi.fn(),
  toolboxes: vi.fn(),
  registry: vi.fn(),
  catalog: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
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
  },
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const GUARDRAIL_ID = "grd_01900000-0000-7000-8000-000000000008";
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

function agentFixture(): AgentSpec.Detail {
  return {
    spec: AgentSpec.Info.parse({
      id: AGENT_ID,
      name: "trip-planner",
      description: "Plans trips.",
      category: "travel",
    }),
    revision: 1,
    errors: [],
  };
}

function toolboxFixture(): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id: TOOLBOX_ID,
    name: "payments",
    description: "Charge cards.",
    category: "finance",
    prefix: "pay",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
  });
}

function registryFixture(): Registry.Summary {
  return Registry.Summary.parse({
    id: GUARDRAIL_ID,
    kind: "guardrail",
    name: "pii-filter",
    category: "common",
    description: "Redacts emails.",
    updatedAt: STAMP,
  });
}

function catalogFixture(): Catalog.Tool {
  return Catalog.Tool.parse({
    name: "pay_charge",
    description: "Charge a card.",
    parameters: { type: "object" },
    strict: false,
    source: {
      type: "toolbox",
      toolboxID: TOOLBOX_ID,
      toolboxVersion: 2,
      toolboxName: "payments",
      sourceID: "pay",
    },
    version: 2,
    risk: "write",
    category: "finance",
    pin: {
      toolboxID: TOOLBOX_ID,
      toolboxVersion: 2,
      sourceID: "pay",
      toolName: "pay_charge",
      definitionHash: "hash",
    },
    review: {
      state: "approved",
      baselineHash: null,
      currentHash: "hash",
      reviewedAt: null,
    },
    permission: { default: "ask", patterns: [] },
  });
}

function paletteTree(
  user: typeof contributor | typeof admin,
  opened: boolean,
  onClose: () => void,
) {
  return (
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <CommandPalette opened={opened} onClose={onClose} />
    </AuthProvider>
  );
}

function renderPalette({
  user = contributor,
  opened = true,
  onClose = vi.fn(),
  locale,
}: {
  user?: typeof contributor | typeof admin;
  opened?: boolean;
  onClose?: () => void;
  locale?: "en" | "vi";
} = {}) {
  return render(paletteTree(user, opened, onClose), locale ? { locale } : {});
}

beforeEach(() => {
  clearClientCache();
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.specs.mockReset().mockResolvedValue([agentFixture()]);
  mocks.agents.mockReset().mockResolvedValue([
    {
      id: AGENT_ID,
      name: "trip-planner",
      description: "Plans trips.",
      mode: "primary",
      model: "gpt-4.1",
      tools: [],
    },
  ]);
  mocks.toolboxes.mockReset().mockResolvedValue([toolboxFixture()]);
  mocks.registry.mockReset().mockResolvedValue([registryFixture()]);
  mocks.catalog.mockReset().mockResolvedValue([catalogFixture()]);
});

afterEach(() => clearClientCache());

it("does not load data while closed and loads lazily with grouped results on open", async () => {
  const onClose = vi.fn();
  const view = renderPalette({ user: admin, opened: false, onClose });
  expect(screen.queryByRole("dialog", { name: "Quick switch" })).toBeNull();
  expect(mocks.specs).not.toHaveBeenCalled();
  expect(mocks.toolboxes).not.toHaveBeenCalled();
  expect(mocks.registry).not.toHaveBeenCalled();
  expect(mocks.catalog).not.toHaveBeenCalled();

  view.rerender(paletteTree(admin, true, onClose));
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  await waitFor(() =>
    expect(
      within(dialog).getByRole("option", { name: /trip-planner/ }),
    ).toBeInTheDocument(),
  );
  expect(mocks.specs).toHaveBeenCalledTimes(1);
  expect(mocks.toolboxes).toHaveBeenCalledTimes(1);
  expect(mocks.registry).toHaveBeenCalledTimes(1);
  expect(mocks.catalog).toHaveBeenCalledTimes(1);

  const input = within(dialog).getByRole("combobox", {
    name: /Search agents, toolboxes, registry items and tools/,
  });
  expect(input).toHaveAttribute("aria-expanded", "true");
  expect(input).toHaveAttribute(
    "aria-controls",
    within(dialog).getByRole("listbox").id,
  );
  expect(
    within(within(dialog).getByRole("group", { name: "Agents" })).getByRole(
      "option",
      { name: /trip-planner/ },
    ),
  ).toHaveTextContent("travel");
  expect(
    within(dialog).getByRole("group", { name: "Toolboxes" }),
  ).toHaveTextContent("pay");
  expect(
    within(dialog).getByRole("group", { name: "Library" }),
  ).toHaveTextContent("pii-filter");
  expect(
    within(dialog).getByRole("group", { name: "Catalog tools" }),
  ).toHaveTextContent("pay_charge");

  fireEvent.click(within(dialog).getByRole("option", { name: /pii-filter/ }));
  expect(mocks.push).toHaveBeenCalledWith(`/registry/${GUARDRAIL_ID}`);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("searches a contributor's runnable agents without asking for definitions", async () => {
  renderPalette();
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  const option = await within(dialog).findByRole("option", {
    name: /trip-planner/,
  });
  expect(mocks.specs).not.toHaveBeenCalled();
  expect(within(dialog).queryByRole("alert")).toBeNull();
  fireEvent.click(option);
  expect(mocks.push).toHaveBeenCalledWith(`/agents/${AGENT_ID}`);
});

it("focuses the combobox, moves with arrow keys, wraps and navigates with Enter", async () => {
  const onClose = vi.fn();
  renderPalette({ onClose });
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  await waitFor(() =>
    expect(
      within(dialog).getByRole("option", { name: /trip-planner/ }),
    ).toBeInTheDocument(),
  );
  const input = within(dialog).getByRole("combobox");
  await waitFor(() => expect(input).toHaveFocus());
  expect(dialog.contains(document.activeElement)).toBe(true);

  const options = within(dialog).getAllByRole("option");
  expect(input).toHaveAttribute("aria-activedescendant", options[0]?.id);
  expect(options[0]).toHaveAttribute("aria-selected", "true");

  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(input).toHaveAttribute(
    "aria-activedescendant",
    options[options.length - 1]?.id,
  );
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-activedescendant", options[0]?.id);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-activedescendant", options[1]?.id);

  fireEvent.change(input, { target: { value: "payments" } });
  await waitFor(() =>
    expect(within(dialog).getAllByRole("option")).toHaveLength(2),
  );
  const filtered = within(dialog).getAllByRole("option");
  expect(filtered[0]).toHaveTextContent("payments");
  expect(filtered[0]).toHaveAttribute("aria-selected", "true");
  expect(input).toHaveAttribute("aria-activedescendant", filtered[0]?.id);

  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-activedescendant", filtered[1]?.id);
  expect(filtered[1]).toHaveAttribute("aria-selected", "true");
  expect(filtered[0]).toHaveAttribute("aria-selected", "false");

  fireEvent.keyDown(input, { key: "Enter" });
  expect(mocks.push).toHaveBeenCalledWith("/catalog/pay_charge");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("closes on Escape", async () => {
  const onClose = vi.fn();
  renderPalette({ onClose });
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  await waitFor(() =>
    expect(within(dialog).getByRole("combobox")).toHaveFocus(),
  );
  fireEvent.keyDown(window, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("shows loading while a source is pending and announces the result count", async () => {
  let resolveAgents: (value: AgentSpec.Detail[]) => void = () => {};
  mocks.specs.mockImplementation(
    () =>
      new Promise<AgentSpec.Detail[]>((resolve) => {
        resolveAgents = resolve;
      }),
  );
  renderPalette({ user: admin });
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  const status = within(dialog).getByRole("status");
  await waitFor(() => expect(status).toHaveTextContent("Loading…"));

  await act(async () => {
    resolveAgents([agentFixture()]);
    await Promise.resolve();
  });
  expect(
    await within(dialog).findByRole("option", { name: /trip-planner/ }),
  ).toBeInTheDocument();
  await waitFor(() => expect(status).toHaveTextContent(/\d+ results/));
});

it("keeps other results when one source fails and retries failed sources", async () => {
  mocks.registry
    .mockRejectedValueOnce(new Error("Registry offline"))
    .mockResolvedValueOnce([registryFixture()]);
  renderPalette();
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Could not load Library. Showing available results.",
  );
  expect(
    within(dialog).getByRole("option", { name: /trip-planner/ }),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByRole("option", { name: /^payments/ }),
  ).toBeInTheDocument();
  expect(
    within(dialog).queryByRole("option", { name: /pii-filter/ }),
  ).toBeNull();

  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  expect(
    await within(dialog).findByRole("option", { name: /pii-filter/ }),
  ).toBeInTheDocument();
  await waitFor(() => expect(mocks.registry).toHaveBeenCalledTimes(2));
  expect(within(dialog).queryByRole("alert")).toBeNull();
});

it("shows an empty state for empty lists and no-match feedback for queries", async () => {
  mocks.agents.mockResolvedValue([]);
  mocks.toolboxes.mockResolvedValue([]);
  mocks.registry.mockResolvedValue([]);
  mocks.catalog.mockResolvedValue([]);
  renderPalette();
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  expect(
    await within(dialog).findByText("Nothing to search yet"),
  ).toBeInTheDocument();
  const input = within(dialog).getByRole("combobox");
  fireEvent.change(input, { target: { value: "nothing-matches" } });
  expect(
    within(dialog).getByText("No results for “nothing-matches”"),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole("status")).toHaveTextContent("0 results");
});

it("omits admin-only pages for contributors", async () => {
  renderPalette({ user: contributor });
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  await waitFor(() =>
    expect(
      within(dialog).getByRole("option", { name: /trip-planner/ }),
    ).toBeInTheDocument(),
  );
  const pageText = within(dialog)
    .getAllByRole("option")
    .map((option) => option.textContent ?? "")
    .join("\n");
  for (const adminPage of [
    "Providers",
    "Reviews",
    "People",
    "Single sign-on",
  ]) {
    expect(pageText).not.toContain(adminPage);
  }
  expect(pageText).toContain("Runs");
  expect(pageText).toContain("Secrets");

  const input = within(dialog).getByRole("combobox");
  fireEvent.change(input, { target: { value: "providers" } });
  expect(within(dialog).queryByRole("option")).toBeNull();
  expect(
    within(dialog).getByText("No results for “providers”"),
  ).toBeInTheDocument();
});

it("shows admin-only pages for admins", async () => {
  renderPalette({ user: admin });
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  await waitFor(() =>
    expect(
      within(dialog).getByRole("option", { name: /trip-planner/ }),
    ).toBeInTheDocument(),
  );
  const pageText = within(dialog)
    .getAllByRole("option")
    .map((option) => option.textContent ?? "")
    .join("\n");
  expect(pageText).not.toContain("Reviews");
  expect(pageText).toContain("Admin");
  expect(pageText).not.toContain("Providers");
  expect(pageText).not.toContain("People");

  const input = within(dialog).getByRole("combobox");
  fireEvent.change(input, { target: { value: "admin" } });
  expect(
    await within(dialog).findByRole("option", { name: /Admin/ }),
  ).toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(mocks.push).toHaveBeenCalledWith("/admin");
});

it("renders palette copy in Vietnamese", async () => {
  renderPalette({ locale: "vi" });
  const dialog = await screen.findByRole("dialog", { name: "Chuyển nhanh" });
  expect(
    within(dialog).getByRole("combobox", { name: /Tìm trợ lý/ }),
  ).toBeInTheDocument();
  expect(
    await within(dialog).findByRole("option", { name: /trip-planner/ }),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByRole("group", { name: "Trang" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(within(dialog).getByRole("status")).toHaveTextContent(/kết quả/),
  );
});
