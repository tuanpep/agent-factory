import { Catalog } from "@xone/contracts/catalog";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { CatalogPage } from "./catalog-page";

function renderCatalog(locale: "en" | "vi" = "en") {
  const user = {
    id: "usr_01900000-0000-7000-8000-000000000001",
    name: "Admin",
    email: "admin@example.test",
    role: "admin",
    disabled: false,
    createdAt: STAMP,
    updatedAt: STAMP,
  } as const;
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <CatalogPage />
    </AuthProvider>,
    { locale },
  );
}

const navigation = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/catalog",
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ replace: navigation.replace }),
}));

const mocks = vi.hoisted(() => ({
  tools: vi.fn(),
  categories: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    catalog: {
      tools: (...args: unknown[]) => mocks.tools(...args),
      categories: () => mocks.categories(),
    },
  },
}));

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000008";
const HASH = "a".repeat(64);
const CURRENT_HASH = "b".repeat(64);
const STAMP = "2026-01-15T10:30:00.000Z";

const toolboxTool: Catalog.Tool = Catalog.Tool.parse({
  name: "orders_list",
  description: "List every order with filters and pagination details.",
  parameters: {
    type: "object",
    properties: { status: { type: "string" } },
    required: ["status"],
  },
  strict: true,
  source: {
    type: "toolbox",
    toolboxID: TOOLBOX_ID,
    toolboxVersion: 2,
    toolboxName: "Orders",
    sourceID: "orders",
  },
  version: 2,
  risk: "write",
  category: "sales",
  pin: {
    toolboxID: TOOLBOX_ID,
    toolboxVersion: 2,
    sourceID: "orders",
    toolName: "list",
    definitionHash: HASH,
  },
  review: {
    state: "approved",
    baselineHash: HASH,
    currentHash: CURRENT_HASH,
    reviewedAt: STAMP,
  },
  permission: {
    default: "ask",
    patterns: [
      { tool: "orders_*", pattern: "*", action: "ask" },
      { tool: "*", pattern: "orders/*", action: "deny" },
    ],
  },
});

const mcpTool: Catalog.Tool = Catalog.Tool.parse({
  name: "gh_search",
  description: "Search GitHub issues.",
  parameters: { type: "object", properties: {} },
  strict: false,
  source: {
    type: "mcp",
    mcpID: MCP_ID,
    mcpName: "GitHub",
    prefix: "gh",
    remoteName: "search",
  },
  version: null,
  risk: "read",
  category: "common",
  pin: {
    sourceID: MCP_ID,
    toolName: "gh_search",
    definitionHash: HASH,
  },
  review: {
    state: "changed",
    baselineHash: HASH,
    currentHash: CURRENT_HASH,
    reviewedAt: null,
  },
  permission: { default: "allow", patterns: [] },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  clearClientCache();
  navigation.search = "";
  navigation.replace.mockReset();
  mocks.categories.mockReset().mockResolvedValue([
    { name: "common", count: 3 },
    { name: "sales", count: 2 },
  ]);
  mocks.tools.mockReset().mockResolvedValue([toolboxTool, mcpTool]);
});

afterEach(() => {
  clearClientCache();
});

describe("CatalogPage", () => {
  it("restores URL search and category and calls the server with parsed params", async () => {
    navigation.search = "q=orders&category=sales&unknown=ignored";
    renderCatalog();

    expect(
      await screen.findByRole("link", {
        name: "View details for orders_list",
      }),
    ).toHaveAttribute("href", "/catalog/orders_list?q=orders&category=sales");
    await waitFor(() =>
      expect(mocks.tools).toHaveBeenCalledWith({
        q: "orders",
        category: "sales",
      }),
    );
    expect(mocks.categories).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue(
      "sales (2)",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("redirects a legacy ?tool= selection to the detail route", async () => {
    navigation.search = "q=orders&tool=orders_list";
    renderCatalog();

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        "/catalog/orders_list?q=orders",
        { scroll: false },
      ),
    );
  });

  it("shows category counts and a loading skeleton while tools load", async () => {
    const pending = deferred<Catalog.Tool[]>();
    mocks.tools.mockReturnValue(pending.promise);
    renderCatalog();

    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Category" }),
      ).toHaveAttribute("placeholder", "All categories (5)"),
    );
    const table = screen.getByRole("table", { name: "Compiled tools" });
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(4);

    pending.resolve([toolboxTool]);
    expect(
      await screen.findByRole("link", {
        name: "View details for orders_list",
      }),
    ).toBeInTheDocument();
  });

  it("shows the global empty state when there are no compiled tools", async () => {
    mocks.tools.mockResolvedValue([]);
    renderCatalog();

    expect(
      await screen.findByText("No compiled tools yet"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Published toolbox operations and approved MCP tools appear here.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Compiled tools" })).toBeNull();
  });

  it("shows the filtered empty state and clears filters through the URL", async () => {
    navigation.search = "q=missing";
    mocks.tools.mockResolvedValue([]);
    renderCatalog();

    expect(
      await screen.findByText("No tools match these filters"),
    ).toBeInTheDocument();
    expect(screen.getByText("1 active")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Clear filters" });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(navigation.replace).toHaveBeenCalledWith("/catalog", {
      scroll: false,
    });
  });

  it("shows a load error with retry", async () => {
    mocks.tools
      .mockRejectedValueOnce(new Error("Catalog offline"))
      .mockResolvedValueOnce([toolboxTool]);
    renderCatalog();

    expect(await screen.findByText("Catalog offline")).toBeInTheDocument();
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(mocks.tools).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("link", {
        name: "View details for orders_list",
      }),
    ).toBeInTheDocument();
  });

  it("updates the search URL state through router.replace", async () => {
    renderCatalog();

    fireEvent.change(screen.getByLabelText("Search tools"), {
      target: { value: "orders" },
    });
    await waitFor(
      () =>
        expect(navigation.replace).toHaveBeenCalledWith("/catalog?q=orders", {
          scroll: false,
        }),
      { timeout: 1500 },
    );
  });

  it("updates the category URL state through router.replace and keeps the search", async () => {
    navigation.search = "q=orders";
    renderCatalog();

    const category = await screen.findByRole("combobox", {
      name: "Category",
    });
    await waitFor(() =>
      expect(category).toHaveAttribute("placeholder", "All categories (5)"),
    );
    fireEvent.click(category);
    fireEvent.click(await screen.findByText("sales (2)"));
    expect(navigation.replace).toHaveBeenCalledWith(
      "/catalog?q=orders&category=sales",
      { scroll: false },
    );
  });

  it("opens a tool on its detail route and keeps known filters", async () => {
    navigation.search = "q=orders&unknown=1";
    renderCatalog();

    expect(
      await screen.findByRole("link", {
        name: "View details for orders_list",
      }),
    ).toHaveAttribute("href", "/catalog/orders_list?q=orders");
  });

  it("filters tools by source kind and keeps the source in filter links", async () => {
    navigation.search = "source=mcp";
    renderCatalog();

    const mcpLink = await screen.findByRole("link", {
      name: "View details for gh_search",
    });
    expect(mcpLink).toHaveAttribute("href", "/catalog/gh_search?source=mcp");
    expect(
      screen.queryByRole("link", { name: "View details for orders_list" }),
    ).toBeNull();
    expect(mocks.tools).toHaveBeenCalledWith({});
    expect(screen.getByText("1 active")).toBeInTheDocument();

    const source = screen.getByRole("combobox", { name: "Source" });
    fireEvent.click(source);
    fireEvent.click(await screen.findByText("Toolbox"));
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        "/catalog?source=toolbox",
        { scroll: false },
      ),
    );
  });

  it("renders Vietnamese copy in the vi locale", async () => {
    renderCatalog("vi");

    expect(
      await screen.findByRole("heading", { name: "Danh mục" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Xem chi tiết orders_list" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Danh mục" })).toHaveAttribute(
      "placeholder",
      "Tất cả danh mục (5)",
    );
  });
});
