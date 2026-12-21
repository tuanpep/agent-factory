import { Catalog } from "@xone/contracts/catalog";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { CatalogDetailPage } from "./catalog-detail";

const navigation = vi.hoisted(() => ({
  search: "",
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const mocks = vi.hoisted(() => ({
  tools: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    catalog: {
      tools: (...args: unknown[]) => mocks.tools(...args),
    },
  },
}));

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const HASH = "a".repeat(64);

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
  permission: {
    default: "ask",
    patterns: [
      { tool: "orders_*", pattern: "*", action: "ask" },
      { tool: "*", pattern: "orders/*", action: "deny" },
    ],
  },
});

beforeEach(() => {
  clearClientCache();
  navigation.search = "";
  mocks.tools.mockReset().mockResolvedValue([toolboxTool]);
});

afterEach(() => clearClientCache());

it("shows the toolbox tool detail, provenance, pins, patterns and parameters", async () => {
  render(<CatalogDetailPage name="orders_list" />);

  expect(
    await screen.findByRole("heading", { name: "orders_list" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("List every order with filters and pagination details."),
  ).toBeInTheDocument();
  expect(screen.getByText("Write")).toBeInTheDocument();
  expect(screen.getByText("Strict")).toBeInTheDocument();
  expect(screen.getByText("Yes")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Orders" })).toHaveAttribute(
    "href",
    `/toolboxes/${TOOLBOX_ID}`,
  );
  expect(screen.getAllByText("v2").length).toBeGreaterThan(0);
  expect(screen.getAllByText(HASH).length).toBeGreaterThan(0);
  expect(screen.getAllByText("Ask").length).toBeGreaterThan(0);
  expect(
    screen.getByRole("region", { name: "Parameters schema" }),
  ).toHaveTextContent('"status"');
  const patterns = screen.getByRole("table", {
    name: "Matching permission patterns",
  });
  expect(within(patterns).getByText("orders_*")).toBeInTheDocument();
  expect(within(patterns).getByText("orders/*")).toBeInTheDocument();
  expect(within(patterns).getByText("Deny")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /save|delete|edit/i }),
  ).toBeNull();
});

it("keeps list filters on the back link", async () => {
  navigation.search = "q=orders&category=sales";
  render(<CatalogDetailPage name="orders_list" />);

  expect(await screen.findByRole("link", { name: "Catalog" })).toHaveAttribute(
    "href",
    "/catalog?q=orders&category=sales",
  );
});

it("shows a not-found message for a missing tool", async () => {
  render(<CatalogDetailPage name="missing_tool" />);

  expect(
    await screen.findByRole("heading", { name: "Tool not found" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("No compiled tool named missing_tool is available."),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to catalog" })).toHaveAttribute(
    "href",
    "/catalog",
  );
});
