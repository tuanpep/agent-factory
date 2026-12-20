import { AgentSpec } from "@xone/contracts/agent-spec";
import { expect, it } from "vitest";

import {
  activeFilterCount,
  agentCategories,
  defaultAgentListQuery,
  filterAndSortAgents,
  parseAgentListQuery,
  serializeAgentListQuery,
} from "./list-query";

const STAMP_IDS = [
  "agt_00000000-0000-7000-8000-000000000001",
  "agt_00000000-0000-7000-8000-000000000002",
  "agt_00000000-0000-7000-8000-000000000003",
] as const;

function agent(
  index: number,
  name: string,
  overrides: Record<string, unknown> = {},
  errors: AgentSpec.FieldError[] = [],
): AgentSpec.Detail {
  return {
    spec: AgentSpec.Info.parse({
      id: STAMP_IDS[index],
      name,
      ...overrides,
    }),
    errors,
    revision: 1,
  };
}

const agents = [
  agent(0, "zebra", {
    description: "Travel planner",
    category: "travel",
    mode: "subagent",
    model: "gpt-4.1",
  }),
  agent(
    1,
    "alpha",
    { description: "Orders helper", category: "finance", mode: "primary" },
    [{ path: ["tools", 0], message: "Missing toolbox" }],
  ),
  agent(2, "middle", {
    description: "Travel orders",
    category: "travel",
    mode: "all",
  }),
];

it("parses safe defaults, valid params and drops unknown keys", () => {
  expect(parseAgentListQuery(new URLSearchParams())).toEqual(
    defaultAgentListQuery,
  );
  expect(
    parseAgentListQuery(
      new URLSearchParams(
        "q=orders&status=broken&category=travel&sort=category&unknown=1",
      ),
    ),
  ).toEqual({
    q: "orders",
    status: "broken",
    category: "travel",
    sort: "category",
  });
  expect(
    parseAgentListQuery(new URLSearchParams("status=nope&sort=nope")),
  ).toEqual({ status: "all", sort: "name" });
});

it("serializes only non-default params and counts active filters", () => {
  expect(serializeAgentListQuery(defaultAgentListQuery)).toBe("");
  const query = {
    q: "orders",
    status: "ready" as const,
    category: "travel",
    sort: "mode" as const,
  };
  expect(serializeAgentListQuery(query)).toBe(
    "q=orders&status=ready&category=travel&sort=mode",
  );
  expect(activeFilterCount(defaultAgentListQuery)).toBe(0);
  expect(activeFilterCount(query)).toBe(4);
  expect(activeFilterCount({ status: "broken", sort: "name" })).toBe(1);
});

it("filters by search, status and category and sorts by each option", () => {
  const base = parseAgentListQuery(new URLSearchParams());
  expect(
    filterAndSortAgents(agents, { ...base, q: "TRAVEL" }).map(
      ({ spec }) => spec.name,
    ),
  ).toEqual(["middle", "zebra"]);
  expect(
    filterAndSortAgents(agents, { ...base, status: "broken" }).map(
      ({ spec }) => spec.name,
    ),
  ).toEqual(["alpha"]);
  expect(
    filterAndSortAgents(agents, { ...base, status: "ready" }).map(
      ({ spec }) => spec.name,
    ),
  ).toEqual(["middle", "zebra"]);
  expect(
    filterAndSortAgents(agents, { ...base, category: "travel" }).map(
      ({ spec }) => spec.name,
    ),
  ).toEqual(["middle", "zebra"]);
  expect(
    filterAndSortAgents(agents, { ...base, sort: "category" }).map(
      ({ spec }) => spec.category,
    ),
  ).toEqual(["finance", "travel", "travel"]);
  expect(
    filterAndSortAgents(agents, { ...base, sort: "status" }).map(
      ({ errors }) => errors.length,
    ),
  ).toEqual([0, 0, 1]);
  expect(
    filterAndSortAgents(agents, { ...base, sort: "mode" }).map(
      ({ spec }) => spec.mode,
    ),
  ).toEqual(["all", "primary", "subagent"]);
  expect(agentCategories(agents)).toEqual(["finance", "travel"]);
});
