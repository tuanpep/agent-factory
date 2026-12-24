import { Catalog } from "@xone/contracts/catalog";
import { expect, it } from "vitest";

import {
  activeCatalogFilterCount,
  catalogToolsKey,
  catalogToolsQuery,
  catalogListHref,
  catalogToolHref,
  EMPTY_CATALOG_SEARCH,
  findCatalogTool,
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
const HASH = "a".repeat(64);

const toolboxSource: Catalog.Source = {
  type: "toolbox",
  toolboxID: TOOLBOX_ID,
  toolboxVersion: 2,
  toolboxName: "Orders",
  sourceID: "orders",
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
    tool: "orders_list",
  });
  expect(
    toCatalogSearch({
      q: "orders ",
      category: " sales ",
      tool: " orders_list ",
    }),
  ).toBe("q=orders+&category=sales&tool=orders_list");
  expect(parseCatalogSearch(new URLSearchParams("q=orders+")).q).toBe(
    "orders ",
  );
  expect(parseCatalogSearch(new URLSearchParams("source=mcp&tool=x"))).toEqual({
    q: "",
    category: "",
    tool: "x",
  });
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
      tool: "x",
    }),
  ).toEqual({ q: "orders", category: "sales" });
  expect(catalogToolsQuery({ q: "orders", category: "", tool: "" })).toEqual({
    q: "orders",
  });
  expect(catalogToolsQuery(EMPTY_CATALOG_SEARCH)).toEqual({});
  expect(
    catalogToolsKey({
      q: " orders ",
      category: "sales",
      tool: "orders_list",
    }),
  ).toBe(catalogToolsKey({ q: "orders", category: "sales", tool: "" }));
  expect(
    catalogToolsKey({ q: "orders", category: "sales", tool: "" }),
  ).not.toBe(catalogToolsKey({ q: "orders", category: "common", tool: "" }));
  expect(catalogToolsKey(EMPTY_CATALOG_SEARCH)).toBe("catalog.tools:");
});

it("counts active search and category filters but not tool selection", () => {
  expect(activeCatalogFilterCount(EMPTY_CATALOG_SEARCH)).toBe(0);
  expect(
    activeCatalogFilterCount({
      q: "",
      category: "",
      tool: "orders_list",
    }),
  ).toBe(0);
  expect(
    activeCatalogFilterCount({
      q: "orders",
      category: "sales",
      tool: "orders_list",
    }),
  ).toBe(2);
});

it("builds unique row keys and source links", () => {
  const first = tool();
  const differentSource = tool({
    source: { ...toolboxSource, toolboxVersion: 3 },
    version: 3,
  });
  expect(toolRowKey(first)).toBe(toolRowKey(tool()));
  expect(toolRowKey(first)).not.toBe(toolRowKey(differentSource));
  expect(sourceKey(toolboxSource)).toBe(`toolbox:${TOOLBOX_ID}:2:orders`);
  expect(sourceHref(toolboxSource)).toBe(`/toolboxes/${TOOLBOX_ID}`);
  expect(sourceName(toolboxSource)).toBe("Orders");
  expect(formatSourceDetail(first)).toBe("v2 · orders");
});

it("keeps duplicate permission pattern rows uniquely keyed", () => {
  const pattern = { tool: "*", pattern: "*", action: "ask" as const };
  expect(patternRowKey(pattern, 0)).toBe("0:*:*:ask");
  expect(patternRowKey(pattern, 0)).not.toBe(patternRowKey(pattern, 1));
});

it("formats values, parameters, totals and tool lookup", () => {
  expect(formatVersion(2)).toBe("v2");
  expect(formatVersion(null)).toBe("—");
  expect(formatVersion(undefined)).toBe("—");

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
});
