import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";

import { readParam } from "@/app/_lib/list-search";

export const NONE_OWNER = "__none__";

export type PublicationFilter = "published" | "unpublished";
export type EnabledFilter = "enabled" | "disabled";
export type ReviewFilter = ToolboxReview.State | "none";

export type ToolboxListQuery = {
  q: string;
  owner: string | undefined;
  published: PublicationFilter | undefined;
  review: ReviewFilter | undefined;
  enabled: EnabledFilter | undefined;
};

const REVIEW_FILTERS: readonly ReviewFilter[] = [
  "pending",
  "approved",
  "rejected",
  "superseded",
  "none",
];

function oneOf<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T | undefined {
  return value !== undefined && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** Validates URL search params, strips unknown keys and applies safe defaults. */
export function parseToolboxListQuery(
  params: URLSearchParams,
): ToolboxListQuery {
  return {
    q: readParam(params, "q") ?? "",
    owner: readParam(params, "owner"),
    published: oneOf(readParam(params, "published"), [
      "published",
      "unpublished",
    ]),
    review: oneOf(readParam(params, "review"), REVIEW_FILTERS),
    enabled: oneOf(readParam(params, "enabled"), ["enabled", "disabled"]),
  };
}

/** Serializes only the known query keys, omitting empty defaults. */
export function toToolboxListSearch(query: ToolboxListQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.owner) params.set("owner", query.owner);
  if (query.published) params.set("published", query.published);
  if (query.review) params.set("review", query.review);
  if (query.enabled) params.set("enabled", query.enabled);
  return params.toString();
}

export const EMPTY_TOOLBOX_LIST_QUERY: ToolboxListQuery = {
  q: "",
  owner: undefined,
  published: undefined,
  review: undefined,
  enabled: undefined,
};

/** Counts active search and filters for the toolbar status. */
export function activeFilterCount(query: ToolboxListQuery): number {
  return [
    query.q,
    query.owner,
    query.published,
    query.review,
    query.enabled,
  ].filter(Boolean).length;
}

function matchesSearch(toolbox: Toolbox.Summary, needle: string): boolean {
  if (!needle) return true;
  const haystack = [
    toolbox.name,
    toolbox.prefix,
    toolbox.description,
    toolbox.category,
    toolbox.ownerName ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function filterToolboxes(
  toolboxes: readonly Toolbox.Summary[],
  query: ToolboxListQuery,
): Toolbox.Summary[] {
  const needle = query.q.trim().toLowerCase();
  return toolboxes.filter((toolbox) => {
    if (!matchesSearch(toolbox, needle)) return false;
    if (query.owner !== undefined) {
      if (query.owner === NONE_OWNER) {
        if (toolbox.ownerID !== null) return false;
      } else if (toolbox.ownerID !== query.owner) return false;
    }
    if (query.published === "published" && toolbox.publishedVersion === null)
      return false;
    if (query.published === "unpublished" && toolbox.publishedVersion !== null)
      return false;
    if (query.review === "none") {
      if (toolbox.reviewState !== null) return false;
    } else if (
      query.review !== undefined &&
      toolbox.reviewState !== query.review
    ) {
      return false;
    }
    if (query.enabled === "enabled" && !toolbox.enabled) return false;
    if (query.enabled === "disabled" && toolbox.enabled) return false;
    return true;
  });
}
