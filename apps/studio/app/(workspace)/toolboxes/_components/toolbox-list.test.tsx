import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AuthProvider } from "@/app/_components/auth/auth-context";
import { render } from "@/test/render";
import { inWorkspace, MEMBER } from "@/test/workspace";
import { clearClientCache } from "@/app/_lib/use-request";
import { ToolboxList } from "./toolbox-list";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  importManifest: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      list: (...args: unknown[]) => mocks.list(...args),
    },
  },
}));

vi.mock("../_lib/manifest-api", () => ({
  manifestApi: {
    import: (...args: unknown[]) => mocks.importManifest(...args),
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
const ORDERS_ID = "tbx_01900000-0000-7000-8000-000000000001";
const FILES_ID = "tbx_01900000-0000-7000-8000-000000000002";
const STAMP = "2026-01-01T00:00:00.000Z";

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
  nav.push.mockReset();
  mocks.importManifest.mockReset();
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
  render(<ToolboxList />);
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
  render(<ToolboxList />);
  expect(
    await screen.findByRole("link", { name: "files" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "orders" })).toBeNull();
  expect(screen.getByText("2 active")).toBeInTheDocument();
});

it("shows the global empty state when there are no toolboxes", async () => {
  mocks.list.mockResolvedValueOnce([]);
  render(<ToolboxList />);
  expect(await screen.findByText("No toolboxes yet")).toBeInTheDocument();
  expect(
    screen.getAllByRole("link", { name: "New toolbox" }).length,
  ).toBeGreaterThan(0);
});

it("imports a manifest from the dialog and opens the new draft", async () => {
  mocks.importManifest.mockResolvedValueOnce({ id: ORDERS_ID });
  render(<ToolboxList />);
  await screen.findByRole("table", { name: "Toolboxes" });

  fireEvent.click(screen.getByRole("button", { name: "Import manifest" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Manifest JSON/), {
    target: {
      value: JSON.stringify({
        apiVersion: "xone.dev/toolbox/v1",
        name: "orders",
        prefix: "orders",
      }),
    },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

  await waitFor(() => expect(mocks.importManifest).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(nav.push).toHaveBeenCalledWith(`/toolboxes/${ORDERS_ID}`),
  );
});

it("shows a filtered empty state and clears filters back to the list URL", async () => {
  nav.search = "q=zzz";
  render(<ToolboxList />);
  expect(
    await screen.findByText("No toolboxes match these filters"),
  ).toBeInTheDocument();
  const clears = screen.getAllByRole("button", { name: "Clear filters" });
  fireEvent.click(clears[0]!);
  await waitFor(() =>
    expect(nav.replace).toHaveBeenCalledWith("/toolboxes", { scroll: false }),
  );
});

it("offers a workspace viewer no way to create or import toolboxes", async () => {
  mocks.list.mockResolvedValueOnce([]);
  render(
    <AuthProvider
      value={{ user: inWorkspace(MEMBER, "viewer"), logout: vi.fn() }}
    >
      <ToolboxList />
    </AuthProvider>,
  );
  expect(await screen.findByText("No toolboxes yet")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "New toolbox" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Import manifest" })).toBeNull();
});
