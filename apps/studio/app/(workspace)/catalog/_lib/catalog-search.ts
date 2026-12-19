import { Catalog } from "@xone/contracts/catalog";

import { readParam } from "@/app/_lib/list-search";

export const MAX_TOOL_PARAM_LENGTH = 200;

export type CatalogSearch = {
  q: string;
  category: string;
  tool: string;
};

export const EMPTY_CATALOG_SEARCH: CatalogSearch = {
  q: "",
  category: "",
  tool: "",
};

export type CatalogPattern = Catalog.Tool["permission"]["patterns"][number];

function parseQueryText(
  raw: string | undefined,
  key: "q" | "category",
  preserveRaw: boolean,
): string {
  if (raw === undefined) return "";
  const parsed = Catalog.Query.safeParse({ [key]: raw });
  if (!parsed.success) return "";
  const canonical = parsed.data[key] ?? "";
  if (canonical === "") return "";
  return preserveRaw ? raw : canonical;
}

function parseToolParam(raw: string | undefined): string {
  if (raw === undefined) return "";
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_TOOL_PARAM_LENGTH
    ? trimmed
    : "";
}

/** Validates catalog URL params, ignoring unknown keys and applying safe defaults. */
export function parseCatalogSearch(params: URLSearchParams): CatalogSearch {
  return {
    q: parseQueryText(readParam(params, "q"), "q", true),
    category: parseQueryText(readParam(params, "category"), "category", false),
    tool: parseToolParam(readParam(params, "tool")),
  };
}

/** Serializes only the known catalog keys, omitting empty defaults. */
export function toCatalogSearch(search: CatalogSearch): string {
  const params = new URLSearchParams();
  if (search.q.trim() !== "") params.set("q", search.q);
  const category = search.category.trim();
  if (category !== "") params.set("category", category);
  const tool = search.tool.trim();
  if (tool !== "") params.set("tool", tool);
  return params.toString();
}

/** Server query built from validated URL state; `tool` is client-side selection only. */
export function catalogToolsQuery(search: CatalogSearch): Catalog.Query {
  const q = search.q.trim();
  const category = search.category.trim();
  return {
    ...(q !== "" ? { q } : {}),
    ...(category !== "" ? { category } : {}),
  };
}

/** Stable resource-cache key for the current server query without selected-tool noise. */
export function catalogToolsKey(search: CatalogSearch): string {
  const query = catalogToolsQuery(search);
  const params = new URLSearchParams();
  if (query.q !== undefined) params.set("q", query.q);
  if (query.category !== undefined) params.set("category", query.category);
  return `catalog.tools:${params.toString()}`;
}

export function activeCatalogFilterCount(search: CatalogSearch): number {
  const query = catalogToolsQuery(search);
  return [query.q !== undefined, query.category !== undefined].filter(Boolean)
    .length;
}

export function sourceKey(source: Catalog.Source): string {
  return source.type === "toolbox"
    ? `toolbox:${source.toolboxID}:${source.toolboxVersion}:${source.sourceID}`
    : `mcp:${source.mcpID}:${source.remoteName}`;
}

export function toolRowKey(
  tool: Pick<Catalog.Tool, "name" | "source">,
): string {
  return `${sourceKey(tool.source)}:${tool.name}`;
}

export function sourceHref(source: Catalog.Source): string {
  return source.type === "toolbox"
    ? `/toolboxes/${source.toolboxID}`
    : `/registry/${source.mcpID}`;
}

export function sourceName(source: Catalog.Source): string {
  return source.type === "toolbox" ? source.toolboxName : source.mcpName;
}

export function formatSourceDetail(tool: Pick<Catalog.Tool, "source">): string {
  const source = tool.source;
  return source.type === "toolbox"
    ? `v${source.toolboxVersion} · ${source.sourceID}`
    : `${source.prefix} · ${source.remoteName}`;
}

export function formatVersion(version: number | null | undefined): string {
  return version === null || version === undefined ? "—" : `v${version}`;
}

export function formatHash(hash: string | null): string {
  return hash ?? "—";
}

export function formatDateTime(value: string | null, locale: string): string {
  if (value === null) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatParameters(parameters: Record<string, unknown>): string {
  return JSON.stringify(parameters, null, 2);
}

export function patternRowKey(pattern: CatalogPattern, index: number): string {
  return `${index}:${pattern.tool}:${pattern.pattern}:${pattern.action}`;
}

export function totalCategoryCount(
  categories: readonly Catalog.CategoryCount[],
): number {
  return categories.reduce((total, category) => total + category.count, 0);
}

/** Detail route for a compiled tool, keeping list filters on the query string. */
export function catalogToolHref(
  name: string,
  search: Pick<CatalogSearch, "q" | "category">,
): string {
  const query = toCatalogSearch({
    q: search.q,
    category: search.category,
    tool: "",
  });
  const path = `/catalog/${encodeURIComponent(name)}`;
  return query ? `${path}?${query}` : path;
}

/** List URL that restores catalog filters after leaving a detail route. */
export function catalogListHref(
  search: Pick<CatalogSearch, "q" | "category">,
): string {
  const query = toCatalogSearch({
    q: search.q,
    category: search.category,
    tool: "",
  });
  return query ? `/catalog?${query}` : "/catalog";
}

export function findCatalogTool(
  tools: readonly Catalog.Tool[],
  name: string,
): Catalog.Tool | undefined {
  return name === "" ? undefined : tools.find((tool) => tool.name === name);
}

/** Tools whose MCP review definition changed or still awaits an operator. */
export function toolsNeedingReview(
  tools: readonly Catalog.Tool[],
): Catalog.Tool[] {
  return tools.filter((tool) => tool.review.state !== "approved");
}
