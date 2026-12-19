import { Catalog } from "@xone/contracts/catalog";
import { expect, it } from "vitest";

import {
  activeCatalogFilterCount,
  catalogToolsKey,
  catalogToolsQuery,
  catalogListHref,
  catalogToolHref,
  EMPTY_CATALOG_SEARCH,
  filterCatalogTools,
  findCatalogTool,
  formatDateTime,
  formatHash,
  formatParameters,
  formatSourceDetail,
  formatVersion,
  MAX_TOOL_PARAM_LENGTH,
  parseCatalogSearch,
  patternRowKey,
  sourceHref,
  sourceKey,
  sourceName,
  toCatalogSearch,
  toolRowKey,
  totalCategoryCount,
} from "./catalog-search";

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000008";
const HASH = "a".repeat(64);
const STAMP = "2026-01-15T10:30:00.000Z";

const toolboxSource: Catalog.Source = {
  type: "toolbox",
  toolboxID: TOOLBOX_ID,
  toolboxVersion: 2,
  toolboxName: "Orders",
  sourceID: "orders",
};

const mcpSource: Catalog.Source = {
  type: "mcp",
  mcpID: MCP_ID,
  mcpName: "GitHub",
  prefix: "gh",
  remoteName: "search",
};

function tool(overrides: Partial<Catalog.Tool> = {}): Catalog.Tool {
  return Catalog.Tool.parse({
    name: "orders_list",
    description: "List orders.",
    parameters: { type: "object" },
    strict: true,
    source: toolboxSource,
    version: 2,
    risk: "read",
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
      currentHash: HASH,
      reviewedAt: null,
    },
    permission: { default: "allow", patterns: [] },
    ...overrides,
  });
}

it("parses known params, strips unknown keys and applies empty defaults", () => {
  const params = new URLSearchParams(
    "q=orders&category=sales&tool=orders_list&unknown=1",
  );
  expect(parseCatalogSearch(params)).toEqual({
    q: "orders",
    category: "sales",
    source: "",
    tool: "orders_list",
  });
  expect(toCatalogSearch(parseCatalogSearch(params))).toBe(
    "q=orders&category=sales&tool=orders_list",
  );
  expect(parseCatalogSearch(new URLSearchParams(""))).toEqual(
    EMPTY_CATALOG_SEARCH,
  );
  expect(toCatalogSearch(EMPTY_CATALOG_SEARCH)).toBe("");
  expect(parseCatalogSearch(new URLSearchParams("q=&category=&tool="))).toEqual(
    EMPTY_CATALOG_SEARCH,
  );
});

it("validates bounds and trims category/tool while keeping search input spacing", () => {
  expect(
    parseCatalogSearch(
      new URLSearchParams("category=%20sales%20&tool=%20orders_list%20"),
    ),
  ).toEqual({
    q: "",
    category: "sales",
    source: "",
    tool: "orders_list",
  });
  expect(
    toCatalogSearch({
      q: "orders ",
      category: " sales ",
      source: "",
      tool: " orders_list ",
    }),
  ).toBe("q=orders+&category=sales&tool=orders_list");
  expect(parseCatalogSearch(new URLSearchParams("q=orders+")).q).toBe(
    "orders ",
  );
  expect(parseCatalogSearch(new URLSearchParams("source=mcp&tool=x"))).toEqual({
    q: "",
    category: "",
    source: "mcp",
    tool: "x",
  });
  expect(parseCatalogSearch(new URLSearchParams("source=toolbox")).source).toBe(
    "toolbox",
  );
  expect(parseCatalogSearch(new URLSearchParams("source=other")).source).toBe(
    "",
  );
  expect(
    toCatalogSearch({
      q: "",
      category: "",
      source: "mcp",
      tool: "",
    }),
  ).toBe("source=mcp");
  expect(parseCatalogSearch(new URLSearchParams("q=%20%20"))).toEqual(
    EMPTY_CATALOG_SEARCH,
  );
  expect(
    parseCatalogSearch(new URLSearchParams({ q: "x".repeat(201) })),
  ).toEqual(EMPTY_CATALOG_SEARCH);
  expect(
    parseCatalogSearch(new URLSearchParams({ category: "c".repeat(41) })),
  ).toEqual(EMPTY_CATALOG_SEARCH);
  expect(
    parseCatalogSearch(
      new URLSearchParams({ tool: "t".repeat(MAX_TOOL_PARAM_LENGTH + 1) }),
    ),
  ).toEqual(EMPTY_CATALOG_SEARCH);
  expect(
    parseCatalogSearch(new URLSearchParams({ q: "x".repeat(200) })).q,
  ).toBe("x".repeat(200));
});

it("builds server query and stable cache keys without tool selection", () => {
  expect(
    catalogToolsQuery({
      q: " orders ",
      category: " sales ",
      source: "mcp",
      tool: "x",
    }),
  ).toEqual({ q: "orders", category: "sales" });
  expect(
    catalogToolsQuery({ q: "orders", category: "", source: "", tool: "" }),
  ).toEqual({
    q: "orders",
  });
  expect(catalogToolsQuery(EMPTY_CATALOG_SEARCH)).toEqual({});
  expect(
    catalogToolsKey({
      q: " orders ",
      category: "sales",
      source: "",
      tool: "orders_list",
    }),
  ).toBe(
    catalogToolsKey({ q: "orders", category: "sales", source: "", tool: "" }),
  );
  expect(
    catalogToolsKey({ q: "orders", category: "sales", source: "", tool: "" }),
  ).not.toBe(
    catalogToolsKey({ q: "orders", category: "common", source: "", tool: "" }),
  );
  expect(catalogToolsKey(EMPTY_CATALOG_SEARCH)).toBe("catalog.tools:");
});

it("counts active search, category and source filters but not tool selection", () => {
  expect(activeCatalogFilterCount(EMPTY_CATALOG_SEARCH)).toBe(0);
  expect(
    activeCatalogFilterCount({
      q: "",
      category: "",
      source: "",
      tool: "orders_list",
    }),
  ).toBe(0);
  expect(
    activeCatalogFilterCount({
      q: "orders",
      category: "sales",
      source: "toolbox",
      tool: "orders_list",
    }),
  ).toBe(3);
  expect(
    activeCatalogFilterCount({
      q: "",
      category: "",
      source: "mcp",
      tool: "",
    }),
  ).toBe(1);
});

it("filters loaded catalog tools by source kind", () => {
  const mcpTool = tool({
    source: mcpSource,
    version: null,
    pin: {
      sourceID: MCP_ID,
      toolName: "orders_list",
      definitionHash: HASH,
    },
  });
  expect(filterCatalogTools([tool(), mcpTool], { source: "" })).toHaveLength(2);
  expect(filterCatalogTools([tool(), mcpTool], { source: "toolbox" })).toEqual([
    tool(),
  ]);
  expect(filterCatalogTools([tool(), mcpTool], { source: "mcp" })).toEqual([
    mcpTool,
  ]);
});

it("builds unique row keys and source links", () => {
  const first = tool();
  const duplicateNameOtherSource = tool({
    source: mcpSource,
    version: null,
    pin: {
      sourceID: MCP_ID,
      toolName: "orders_list",
      definitionHash: HASH,
    },
  });
  expect(toolRowKey(first)).toBe(toolRowKey(tool()));
  expect(toolRowKey(first)).not.toBe(toolRowKey(duplicateNameOtherSource));
  expect(sourceKey(toolboxSource)).not.toBe(sourceKey(mcpSource));
  expect(sourceHref(toolboxSource)).toBe(`/toolboxes/${TOOLBOX_ID}`);
  expect(sourceHref(mcpSource)).toBe(`/registry/${MCP_ID}`);
  expect(sourceName(toolboxSource)).toBe("Orders");
  expect(sourceName(mcpSource)).toBe("GitHub");
  expect(formatSourceDetail(first)).toBe("v2 · orders");
  expect(formatSourceDetail(duplicateNameOtherSource)).toBe("gh · search");
});

it("keeps duplicate permission pattern rows uniquely keyed", () => {
  const pattern = { tool: "*", pattern: "*", action: "ask" as const };
  expect(patternRowKey(pattern, 0)).toBe("0:*:*:ask");
  expect(patternRowKey(pattern, 0)).not.toBe(patternRowKey(pattern, 1));
});

it("formats nullable values, parameters, totals and tool lookup", () => {
  expect(formatVersion(2)).toBe("v2");
  expect(formatVersion(null)).toBe("—");
  expect(formatVersion(undefined)).toBe("—");
  expect(formatHash(null)).toBe("—");
  expect(formatHash(HASH)).toBe(HASH);
  expect(formatDateTime(null, "en")).toBe("—");
  expect(formatDateTime("not a date", "en")).toBe("not a date");
  expect(formatDateTime(STAMP, "en")).toContain("2026");

  const parameters = { type: "object", properties: { id: { type: "string" } } };
  expect(formatParameters(parameters)).toBe(
    JSON.stringify(parameters, null, 2),
  );
  expect(
    totalCategoryCount([
      { name: "sales", count: 2 },
      { name: "common", count: 5 },
    ]),
  ).toBe(7);
  expect(totalCategoryCount([])).toBe(0);
  expect(findCatalogTool([tool()], "orders_list")?.name).toBe("orders_list");
  expect(findCatalogTool([tool()], "")).toBeUndefined();
  expect(findCatalogTool([tool()], "missing")).toBeUndefined();
});

it("builds detail and list hrefs that keep catalog filters", () => {
  expect(
    catalogToolHref("orders_list", { q: "orders", category: "sales" }),
  ).toBe("/catalog/orders_list?q=orders&category=sales");
  expect(catalogToolHref("gh search", { q: "", category: "" })).toBe(
    "/catalog/gh%20search",
  );
  expect(catalogListHref({ q: "orders", category: "" })).toBe(
    "/catalog?q=orders",
  );
  expect(catalogListHref({ q: "", category: "" })).toBe("/catalog");
  expect(
    catalogToolHref("gh_search", {
      q: "gh",
      category: "common",
      source: "mcp",
    }),
  ).toBe("/catalog/gh_search?q=gh&category=common&source=mcp");
  expect(catalogListHref({ q: "", category: "", source: "toolbox" })).toBe(
    "/catalog?source=toolbox",
  );
});
