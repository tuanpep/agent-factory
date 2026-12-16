import type { Session } from "@xone/contracts/session";

export const SESSION_PAGE_SIZE = 25;

export type TimeRange = Session.TimeRange;

export type SessionFilter = {
  query: string;
  agentIDs: string[];
  time: Session.TimeRange;
};

export const emptySessionFilter: SessionFilter = {
  query: "",
  agentIDs: [],
  time: "any",
};

export function countActiveFilters(filter: SessionFilter) {
  return (
    (filter.query.trim() ? 1 : 0) +
    (filter.agentIDs.length > 0 ? 1 : 0) +
    (filter.time === "any" ? 0 : 1)
  );
}

export function sessionListQuery(
  filter: SessionFilter,
  archived: boolean,
  offset = 0,
  limit = SESSION_PAGE_SIZE,
): Session.ListQuery {
  const query = filter.query.trim();
  return {
    ...(query ? { q: query } : {}),
    ...(filter.agentIDs.length ? { agentIDs: filter.agentIDs.join(",") } : {}),
    time: filter.time,
    archived: archived ? "true" : "false",
    limit,
    offset,
  };
}

export function hasActiveFilters(filter: SessionFilter) {
  return countActiveFilters(filter) > 0;
}
