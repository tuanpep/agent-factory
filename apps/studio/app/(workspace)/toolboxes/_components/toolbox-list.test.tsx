import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { ToolboxList } from "./toolbox-list";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      list: (...args: unknown[]) => mocks.list(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
    },
  },
}));

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  pathname: "/toolboxes",
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const ALICE_ID = "usr_01900000-0000-7000-8000-000000000001";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000002";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000003";
const ORDERS_ID = "tbx_01900000-0000-7000-8000-000000000001";
const FILES_ID = "tbx_01900000-0000-7000-8000-000000000002";
const STAMP = "2026-01-01T00:00:00.000Z";

const alice = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const admin = {
  ...alice,
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
} as const;

function renderList(user: typeof alice | typeof admin = admin) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <ToolboxList />
    </AuthProvider>,
  );
}

function summary(
  id: string,
  name: string,
  overrides: Partial<Toolbox.Summary> = {},
): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id,
    name,
    description: "",
    category: "common",
    prefix: name,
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

beforeEach(() => {
  clearClientCache();
  nav.search = "";
  nav.replace.mockReset();
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.list.mockReset().mockResolvedValue([
    summary(ORDERS_ID, "orders", {
      description: "Read orders.",
      prefix: "orders",
      category: "sales",
      publishedVersion: 2,
      reviewState: "pending",
    }),
    summary(FILES_ID, "files", {
      prefix: "files",
      category: "files",
      publishedVersion: null,
      enabled: false,
      reviewState: null,
      ownerID: BOB_ID,
      ownerName: "Bob",
    }),
  ]);
});

afterEach(() => clearClientCache());

it("lists toolboxes with their columns and links rows to the editor", async () => {
  renderList();
  const table = await screen.findByRole("table", { name: "Toolboxes" });
  expect(table).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "orders" })).toHaveAttribute(
    "href",
    `/toolboxes/${ORDERS_ID}`,
  );
  expect(
    within(table).getByRole("link", { name: "files" }),
  ).toBeInTheDocument();
  expect(within(table).getByText("v2")).toBeInTheDocument();
  expect(within(table).getByText("Published")).toBeInTheDocument();
  expect(within(table).getByText("Unpublished")).toBeInTheDocument();
  expect(within(table).getByText("Pending review")).toBeInTheDocument();
  expect(within(table).getByText("sales")).toBeInTheDocument();
  expect(within(table).getByText("Bob")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "New toolbox" })).toHaveAttribute(
    "href",
    "/toolboxes/new",
  );
  expect(
    screen.getByRole("columnheader", { name: "Published version" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("columnheader", { name: "Review state" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("columnheader", { name: "Updated" }),
  ).toBeInTheDocument();
});

it("applies filters from the URL query and shows the active count", async () => {
  nav.search = "published=unpublished&enabled=disabled";
  renderList();
  expect(
    await screen.findByRole("link", { name: "files" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "orders" })).toBeNull();
  expect(screen.getByText("2 active")).toBeInTheDocument();
});

it("shows the global empty state when there are no toolboxes", async () => {
  mocks.list.mockResolvedValueOnce([]);
  renderList();
  expect(await screen.findByText("No toolboxes yet")).toBeInTheDocument();
  expect(
    screen.getAllByRole("link", { name: "New toolbox" }).length,
  ).toBeGreaterThan(0);
});

it("shows a filtered empty state and clears filters back to the list URL", async () => {
  nav.search = "q=zzz";
  renderList();
  expect(
    await screen.findByText("No toolboxes match these filters"),
  ).toBeInTheDocument();
  const clears = screen.getAllByRole("button", { name: "Clear filters" });
  fireEvent.click(clears[0]!);
  await waitFor(() =>
    expect(nav.replace).toHaveBeenCalledWith("/toolboxes", { scroll: false }),
  );
});

it("shows delete only on toolboxes the signed-in user can manage", async () => {
  renderList(alice);
  const ordersRow = (
    await screen.findByRole("link", { name: "orders" })
  ).closest("tr");
  const filesRow = (await screen.findByRole("link", { name: "files" })).closest(
    "tr",
  );
  expect(
    within(ordersRow!).getByRole("button", { name: "Delete" }),
  ).toBeInTheDocument();
  expect(
    within(filesRow!).queryByRole("button", { name: "Delete" }),
  ).toBeNull();
});

it("deletes a toolbox after confirmation and keeps server refusals in the dialog", async () => {
  mocks.remove
    .mockRejectedValueOnce(new Client.Error(400, "Used by: agent-one"))
    .mockResolvedValueOnce(undefined);
  renderList(admin);
  const ordersRow = (
    await screen.findByRole("link", { name: "orders" })
  ).closest("tr");
  fireEvent.click(within(ordersRow!).getByRole("button", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Delete toolbox",
  });
  expect(within(dialog).getByText(/Delete orders\?/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(
    await within(dialog).findByText("Used by: agent-one"),
  ).toBeInTheDocument();
  expect(mocks.remove).toHaveBeenCalledWith(ORDERS_ID);

  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
});
