import { Client } from "@xone/contracts/client";
import { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { RegistryListPage } from "./registry-list-page";

const mocks = vi.hoisted(() => ({
  categories: vi.fn(),
  list: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/registry",
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    registry: {
      categories: (...args: unknown[]) => mocks.categories(...args),
      list: (...args: unknown[]) => mocks.list(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const POLICY_ID = "pol_01900000-0000-7000-8000-000000000010";
const SKILL_ID = "skl_01900000-0000-7000-8000-000000000011";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000012";
const PROMPT_ID = "prm_01900000-0000-7000-8000-000000000013";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const contributor = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const items = [
  Registry.Summary.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "safety",
    category: "common",
    description: "Checks write access",
    updatedAt: STAMP,
  }),
  Registry.Summary.parse({
    id: SKILL_ID,
    kind: "skill",
    name: "travel-policy",
    category: "travel",
    description: "Fare rules",
    updatedAt: STAMP,
  }),
  Registry.Summary.parse({
    id: MCP_ID,
    kind: "mcp",
    name: "GitHub",
    category: "travel",
    description: "GitHub tools",
    updatedAt: STAMP,
  }),
  Registry.Summary.parse({
    id: PROMPT_ID,
    kind: "prompt",
    name: "voice",
    category: "common",
    description: "",
    updatedAt: STAMP,
  }),
];

const categories: Registry.CategoryCount[] = [
  { name: "common", counts: { policy: 1, prompt: 1 } },
  { name: "travel", counts: { skill: 1, mcp: 1 } },
];

function renderList(user: typeof admin | typeof contributor) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <RegistryListPage />
    </AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.search = "";
  mocks.replace.mockReset();
  mocks.push.mockReset();
  mocks.categories.mockReset().mockResolvedValue(categories);
  mocks.list
    .mockReset()
    .mockImplementation((query: Registry.ListQuery = {}) =>
      Promise.resolve(
        items.filter(
          (item) =>
            (!query.kind || item.kind === query.kind) &&
            (!query.category || item.category === query.category),
        ),
      ),
    );
});

afterEach(() => clearClientCache());

it("lists registry items with kind tabs/counts, columns and admin create action", async () => {
  renderList(admin);

  expect(
    await screen.findByRole("heading", { name: "Registry" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Items used by agents/)).toBeNull();
  expect(screen.getByRole("link", { name: "New item" })).toHaveAttribute(
    "href",
    "/registry/new",
  );
  const table = await screen.findByRole("table", { name: "Registry" });
  expect(table).toBeInTheDocument();
  const policyLink = await screen.findByRole("link", { name: "safety" });
  expect(policyLink).toHaveAttribute("href", `/registry/${POLICY_ID}`);
  expect(screen.getByRole("link", { name: "travel-policy" })).toHaveAttribute(
    "href",
    `/registry/${SKILL_ID}`,
  );
  expect(screen.getByText("Checks write access")).toBeInTheDocument();
  expect(screen.getByText("Prompt block")).toBeInTheDocument();
  expect(
    screen.getByRole("columnheader", { name: "Updated" }),
  ).toBeInTheDocument();
  expect(mocks.list).toHaveBeenCalledWith({});

  await waitFor(() =>
    expect(screen.getByRole("tab", { name: /All kinds/ })).toHaveTextContent(
      "4",
    ),
  );
  expect(screen.getByRole("tab", { name: /Policies/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Skills/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /MCP servers/ })).toHaveTextContent(
    "1",
  );
  expect(screen.getByRole("tab", { name: /Prompt blocks/ })).toHaveTextContent(
    "1",
  );
});

it("restores URL kind, category and search state and calls the server query", async () => {
  mocks.search = "kind=skill&category=travel&q=fare&unknown=1";
  renderList(admin);

  expect(
    await screen.findByRole("link", { name: "travel-policy" }),
  ).toBeInTheDocument();
  expect(mocks.list).toHaveBeenCalledWith({
    kind: "skill",
    category: "travel",
  });
  expect(screen.queryByRole("link", { name: "safety" })).toBeNull();
  expect(screen.getByRole("tab", { name: /Skills/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByText("2 active")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("tab", { name: /MCP servers/ })).toHaveTextContent(
      "1",
    ),
  );
  expect(screen.getByRole("tab", { name: /Policies/ })).toHaveTextContent("0");
});

it("writes tab changes to the URL and keeps the category", async () => {
  mocks.search = "category=travel";
  renderList(admin);
  await screen.findByRole("link", { name: "GitHub" });
  fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith(
      "/registry?kind=skill&category=travel",
      { scroll: false },
    ),
  );
});

it("shows a filtered empty state and clears filters back to the kind tab", async () => {
  mocks.search = "kind=skill&q=zzz";
  renderList(admin);
  expect(await screen.findByText("No matching items")).toBeInTheDocument();
  const clears = screen.getAllByRole("button", { name: "Clear filters" });
  fireEvent.click(clears[0]!);
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith("/registry?kind=skill", {
      scroll: false,
    }),
  );
});

it("hides create actions from contributors and shows the global empty state without a CTA", async () => {
  mocks.list.mockResolvedValueOnce([]);
  mocks.categories.mockResolvedValueOnce([]);
  renderList(contributor);
  expect(await screen.findByText("No registry items yet")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New item" })).toBeNull();
});

it("shows an admin global empty state with a create action", async () => {
  mocks.list.mockResolvedValueOnce([]);
  mocks.categories.mockResolvedValueOnce([]);
  mocks.search = "kind=prompt";
  renderList(admin);
  expect(await screen.findByText("No registry items yet")).toBeInTheDocument();
  const links = screen.getAllByRole("link", { name: "New item" });
  expect(links.length).toBeGreaterThan(0);
  expect(
    links.every(
      (link) => link.getAttribute("href") === "/registry/new?kind=prompt",
    ),
  ).toBe(true);
});

it("shows a migration notice and hides creation on the MCP servers tab", async () => {
  mocks.search = "kind=mcp";
  renderList(admin);
  expect(
    await screen.findByText("MCP servers moved to toolboxes"),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("link", { name: "GitHub" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New item" })).toBeNull();
  expect(
    screen.getByRole("link", { name: "Create an MCP source in a toolbox" }),
  ).toHaveAttribute("href", "/toolboxes/new");
});

it("maps a load error to a retryable state", async () => {
  mocks.list.mockRejectedValueOnce(new Client.Error(500, "Boom"));
  renderList(admin);
  expect(await screen.findByText("Boom")).toBeInTheDocument();
  const retry = screen.getByRole("button", { name: "Try again" });
  fireEvent.click(retry);
  expect(
    await screen.findByRole("link", { name: "safety" }),
  ).toBeInTheDocument();
});

it("shows the import manifest action only to admins outside the MCP tab and opens the dialog", async () => {
  const view = renderList(admin);
  expect(
    await screen.findByRole("button", { name: "Import manifest" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Import manifest" }));
  expect(
    await screen.findByRole("dialog", { name: "Import registry manifest" }),
  ).toBeInTheDocument();
  view.unmount();

  clearClientCache();
  mocks.search = "kind=mcp";
  renderList(admin);
  expect(
    await screen.findByText("MCP servers moved to toolboxes"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Import manifest" })).toBeNull();
});
