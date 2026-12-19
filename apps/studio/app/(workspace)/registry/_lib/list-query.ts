import { Registry } from "@xone/contracts/registry";

import { Keys } from "@/app/_lib/keys";
import { readParam } from "@/app/_lib/list-search";

export const KINDS: readonly Registry.Kind[] = Registry.Kind.options;
export const NEW_KIND_DEFAULT: Registry.Kind = "policy";

export type RegistryListQuery = {
  kind?: Registry.Kind;
  category?: string;
  q: string;
};

export const EMPTY_REGISTRY_LIST_QUERY: RegistryListQuery = { q: "" };

export const isRegistryKind = (value: string): value is Registry.Kind =>
  (KINDS as readonly string[]).includes(value);

/** Validates registry URL params, strips unknown keys and applies safe defaults. */
export function parseRegistryListQuery(
  params: URLSearchParams,
): RegistryListQuery {
  const kind = readParam(params, "kind");
  const categoryRaw = readParam(params, "category");
  const category = categoryRaw
    ? Registry.Category.safeParse(categoryRaw)
    : undefined;
  return {
    ...(kind && isRegistryKind(kind) ? { kind } : {}),
    ...(category?.success ? { category: category.data } : {}),
    q: readParam(params, "q") ?? "",
  };
}

/** The kind tab for `/registry/new`; unknown or missing values fall back to policy. */
export function parseRegistryNewKind(params: URLSearchParams): Registry.Kind {
  const kind = readParam(params, "kind");
  return kind && isRegistryKind(kind) ? kind : NEW_KIND_DEFAULT;
}

/** Serializes only known registry queries, omitting empty defaults. */
export function toRegistryListSearch(query: RegistryListQuery): string {
  const params = new URLSearchParams();
  if (query.kind) params.set("kind", query.kind);
  if (query.category) params.set("category", query.category);
  if (query.q.trim() !== "") params.set("q", query.q);
  return params.toString();
}

/** Server query built from parsed URL state; `q` is filtered on the loaded list. */
export function registryListQuery(
  query: RegistryListQuery,
): Registry.ListQuery {
  return {
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.category ? { category: query.category } : {}),
  };
}

/** Stable resource-cache key for the current server query without search noise. */
export function registryListKey(query: RegistryListQuery): string {
  const server = registryListQuery(query);
  const params = new URLSearchParams();
  if (server.kind) params.set("kind", server.kind);
  if (server.category) params.set("category", server.category);
  return Keys.registry.list(params.toString());
}

export function activeRegistryFilterCount(query: RegistryListQuery): number {
  return [query.q.trim() !== "", Boolean(query.category)].filter(Boolean)
    .length;
}

export function filterRegistryItems(
  items: readonly Registry.Summary[],
  query: RegistryListQuery,
): Registry.Summary[] {
  const needle = query.q.trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter((item) =>
    [item.name, item.description, item.category]
      .join(" ")
      .toLowerCase()
      .includes(needle),
  );
}

/** Counts each kind, optionally limited to one category. */
export function kindCounts(
  categories: readonly Registry.CategoryCount[],
  category?: string,
): Record<Registry.Kind, number> {
  const totals: Record<Registry.Kind, number> = {
    policy: 0,
    skill: 0,
    mcp: 0,
    prompt: 0,
  };
  for (const entry of categories) {
    if (category && entry.name !== category) continue;
    for (const kind of KINDS) totals[kind] += entry.counts[kind] ?? 0;
  }
  return totals;
}

export const categoryItemCount = (category: Registry.CategoryCount): number =>
  KINDS.reduce((sum, kind) => sum + (category.counts[kind] ?? 0), 0);

export const totalItemCount = (
  categories: readonly Registry.CategoryCount[],
  category?: string,
): number =>
  Object.values(kindCounts(categories, category)).reduce(
    (sum, count) => sum + count,
    0,
  );

export const totalRegistryCount = (
  categories: readonly Registry.CategoryCount[],
): number =>
  categories.reduce((sum, entry) => sum + categoryItemCount(entry), 0);
