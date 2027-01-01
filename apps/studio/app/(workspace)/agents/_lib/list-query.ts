import type { AgentSpec } from "@xone/contracts/agent-spec";

import { readParam } from "@/app/_lib/list-search";

export const STATUSES = ["all", "ready", "broken"] as const;
export type StatusFilter = (typeof STATUSES)[number];

export const SORTS = ["name", "category", "mode", "status"] as const;
export type AgentSort = (typeof SORTS)[number];

export type AgentListQuery = {
  q?: string;
  status: StatusFilter;
  category?: string;
  sort: AgentSort;
  owner?: "unconfirmed";
};

export const defaultAgentListQuery: AgentListQuery = {
  status: "all",
  sort: "name",
};

const isStatus = (value: string): value is StatusFilter =>
  (STATUSES as readonly string[]).includes(value);

const isSort = (value: string): value is AgentSort =>
  (SORTS as readonly string[]).includes(value);

/** Parses known list params, falling back safely on unknown or missing values. */
export function parseAgentListQuery(params: URLSearchParams): AgentListQuery {
  const q = readParam(params, "q");
  const status = readParam(params, "status");
  const category = readParam(params, "category");
  const sort = readParam(params, "sort");
  const owner = readParam(params, "owner");
  return {
    ...(q ? { q } : {}),
    status: status && isStatus(status) ? status : "all",
    ...(category ? { category } : {}),
    sort: sort && isSort(sort) ? sort : "name",
    ...(owner === "unconfirmed" ? { owner } : {}),
  };
}

/** Builds a URL query string containing only non-default list params. */
export function serializeAgentListQuery(query: AgentListQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status !== "all") params.set("status", query.status);
  if (query.category) params.set("category", query.category);
  if (query.sort !== "name") params.set("sort", query.sort);
  if (query.owner === "unconfirmed") params.set("owner", "unconfirmed");
  return params.toString();
}

export function activeFilterCount(query: AgentListQuery): number {
  return [
    Boolean(query.q),
    query.status !== "all",
    Boolean(query.category),
    query.sort !== "name",
    query.owner === "unconfirmed",
  ].filter(Boolean).length;
}

const compareBySort = (
  left: AgentSpec.Detail,
  right: AgentSpec.Detail,
  sort: AgentSort,
): number => {
  const byName =
    left.spec.name.localeCompare(right.spec.name) ||
    left.spec.id.localeCompare(right.spec.id);
  if (sort === "category") {
    return left.spec.category.localeCompare(right.spec.category) || byName;
  }
  if (sort === "mode") {
    return left.spec.mode.localeCompare(right.spec.mode) || byName;
  }
  if (sort === "status") {
    const leftBroken = left.errors.length > 0 ? 1 : 0;
    const rightBroken = right.errors.length > 0 ? 1 : 0;
    return leftBroken - rightBroken || byName;
  }
  return byName;
};

/** Filters by search/status/category and sorts without changing the stored list. */
export function filterAndSortAgents(
  agents: readonly AgentSpec.Detail[],
  query: AgentListQuery,
): AgentSpec.Detail[] {
  const needle = query.q?.toLocaleLowerCase();
  return agents
    .filter(({ spec, errors }) => {
      if (query.status === "ready" && errors.length > 0) return false;
      if (query.status === "broken" && errors.length === 0) return false;
      if (query.category && spec.category !== query.category) return false;
      if (
        needle &&
        !`${spec.name} ${spec.description}`.toLocaleLowerCase().includes(needle)
      ) {
        return false;
      }
      return true;
    })
    .toSorted((left, right) => compareBySort(left, right, query.sort));
}

/** Categories present in the stored agents, sorted for the filter picker. */
export function agentCategories(agents: readonly AgentSpec.Detail[]): string[] {
  return [...new Set(agents.map(({ spec }) => spec.category))].toSorted(
    (left, right) => left.localeCompare(right),
  );
}
