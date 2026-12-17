// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  countActiveFilters,
  emptySessionFilter,
  hasActiveFilters,
  sessionListQuery,
} from "./session-filter";

describe("sessionListQuery", () => {
  it("turns the sidebar filter and archive view into API query parameters", () => {
    expect(sessionListQuery(emptySessionFilter, false)).toEqual({
      time: "any",
      archived: "false",
      limit: 25,
      offset: 0,
    });
    expect(
      sessionListQuery(
        {
          query: "  research ",
          agentIDs: ["agent_a", "agent_b"],
          time: "week",
        },
        true,
        25,
        25,
      ),
    ).toEqual({
      q: "research",
      agentIDs: "agent_a,agent_b",
      time: "week",
      archived: "true",
      limit: 25,
      offset: 25,
    });
  });
});

describe("countActiveFilters", () => {
  it("counts each active filter group", () => {
    expect(countActiveFilters(emptySessionFilter)).toBe(0);
    expect(hasActiveFilters(emptySessionFilter)).toBe(false);
    expect(countActiveFilters({ ...emptySessionFilter, query: "  " })).toBe(0);
    expect(
      countActiveFilters({
        query: "report",
        agentIDs: ["agent_a"],
        time: "week",
      }),
    ).toBe(3);
    expect(hasActiveFilters({ ...emptySessionFilter, time: "today" })).toBe(
      true,
    );
  });
});
