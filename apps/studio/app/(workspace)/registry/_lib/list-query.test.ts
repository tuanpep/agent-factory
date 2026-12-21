import { Registry } from "@xone/contracts/registry";
import { expect, it } from "vitest";

import {
  activeRegistryFilterCount,
  categoryItemCount,
  filterRegistryItems,
  KINDS,
  kindCounts,
  parseRegistryListQuery,
  parseRegistryNewKind,
  registryListKey,
  registryListQuery,
  toRegistryListSearch,
  totalItemCount,
  totalRegistryCount,
} from "./list-query";

const STAMP = "2026-01-01T00:00:00.000Z";

function summary(
  id: string,
  name: string,
  overrides: Partial<Registry.Summary> = {},
): Registry.Summary {
  return Registry.Summary.parse({
    id,
    kind: "policy",
    name,
    category: "common",
    description: "",
    updatedAt: STAMP,
    ...overrides,
  });
}

const categories: Registry.CategoryCount[] = [
  { name: "common", counts: { policy: 2, prompt: 1 } },
  { name: "travel", counts: { skill: 3, mcp: 1 } },
];

it("exposes all contract kinds", () => {
  expect(KINDS).toEqual(["policy", "guardrail", "skill", "mcp", "prompt"]);
});

it("parses known params, strips unknown and invalid values and applies safe defaults", () => {
  const params = new URLSearchParams(
    "kind=skill&category=travel&q=policy&unknown=1",
  );
  expect(parseRegistryListQuery(params)).toEqual({
    kind: "skill",
    category: "travel",
    q: "policy",
  });
  expect(
    parseRegistryListQuery(
      new URLSearchParams("kind=unknown&category=Bad%20Category"),
    ),
  ).toEqual({ q: "" });
  expect(parseRegistryListQuery(new URLSearchParams())).toEqual({ q: "" });
});

it("serializes only known non-empty queries", () => {
  expect(
    toRegistryListSearch({
      kind: "mcp",
      category: "travel",
      q: "github",
    }),
  ).toBe("kind=mcp&category=travel&q=github");
  expect(
    toRegistryListSearch({ kind: undefined, category: undefined, q: "  " }),
  ).toBe("");
  expect(toRegistryListSearch({ category: "common", q: "x" })).toBe(
    "category=common&q=x",
  );
});

it("resolves the new route kind, falling back to policy", () => {
  expect(parseRegistryNewKind(new URLSearchParams("kind=prompt"))).toBe(
    "prompt",
  );
  expect(parseRegistryNewKind(new URLSearchParams("kind=bad"))).toBe("policy");
  expect(parseRegistryNewKind(new URLSearchParams())).toBe("policy");
});

it("builds server query and stable cache key from kind and category only", () => {
  expect(
    registryListQuery({ kind: "policy", category: "common", q: "x" }),
  ).toEqual({ kind: "policy", category: "common" });
  expect(registryListQuery({ q: "x" })).toEqual({});
  expect(
    registryListKey({ kind: "policy", category: "common", q: "one" }),
  ).toBe(registryListKey({ kind: "policy", category: "common", q: "two" }));
  expect(registryListKey({ kind: "skill", q: "" })).not.toBe(
    registryListKey({ kind: "policy", q: "" }),
  );
});

it("filters loaded summaries by search text across name, description and category", () => {
  const items = [
    summary("p1", "safety", {
      kind: "policy",
      category: "common",
      description: "Checks write access",
    }),
    summary("p2", "travel-brief", {
      kind: "prompt",
      category: "travel",
      description: "Trip rules",
    }),
  ];
  expect(
    filterRegistryItems(items, { q: "WRITE" }).map((item) => item.name),
  ).toEqual(["safety"]);
  expect(
    filterRegistryItems(items, { q: "travel" }).map((item) => item.name),
  ).toEqual(["travel-brief"]);
  expect(filterRegistryItems(items, { q: "" })).toHaveLength(2);
  expect(filterRegistryItems(items, { q: "zzz" })).toEqual([]);
});

it("counts filters, kinds per category and category totals", () => {
  expect(activeRegistryFilterCount({ q: "x", category: "common" })).toBe(2);
  expect(activeRegistryFilterCount({ q: "  ", category: "common" })).toBe(1);
  expect(activeRegistryFilterCount({ q: "" })).toBe(0);

  expect(kindCounts(categories)).toEqual({
    policy: 2,
    guardrail: 0,
    skill: 3,
    mcp: 1,
    prompt: 1,
  });
  expect(kindCounts(categories, "travel")).toEqual({
    policy: 0,
    guardrail: 0,
    skill: 3,
    mcp: 1,
    prompt: 0,
  });
  expect(totalItemCount(categories)).toBe(7);
  expect(totalItemCount(categories, "common")).toBe(3);
  expect(categoryItemCount(categories[1]!)).toBe(4);
  expect(totalRegistryCount(categories)).toBe(7);
});
