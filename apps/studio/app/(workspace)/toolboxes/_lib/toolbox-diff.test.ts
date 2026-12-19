import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  bumpsAtOrAbove,
  bumpSemver,
  dedupeReferences,
  diffSpecs,
  diffTools,
  diffVersions,
  hashMatchState,
  rollbackImpact,
} from "./toolbox-diff";

const base = Toolbox.Spec.parse({
  name: "orders",
  description: "Read orders.",
  category: "travel",
  prefix: "orders",
  enabled: true,
  sources: [
    {
      type: "api",
      id: "orders-api",
      name: "Orders API",
      baseUrl: "https://orders.example",
      credentials: [],
      allowHosts: ["orders.example"],
      operations: [
        {
          name: "get_order",
          description: "Look up one order.",
          method: "GET",
          path: "/orders/{id}",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["id"],
            properties: { id: { type: "string" } },
          },
          fixed: { query: {} },
          response: { select: ["id", "status"] },
          risk: "read",
        },
      ],
    },
  ],
});

it("reports leaf-level definition changes with their paths", () => {
  const source = base.sources[0]!;
  if (source.type !== "api") throw new Error("Expected an API source");
  const changed = {
    ...base,
    description: "Read orders now.",
    sources: [
      {
        ...source,
        operations: [
          {
            ...source.operations[0]!,
            response: { select: ["id"] },
            risk: "write" as const,
            method: "POST" as const,
          },
        ],
      },
    ],
  };
  const changes = diffSpecs(base, changed);
  expect(changes.map((change) => change.path)).toEqual([
    "description",
    "sources[0].operations[0].method",
    "sources[0].operations[0].response.select[1]",
    "sources[0].operations[0].risk",
  ]);
  expect(changes.find((change) => change.path === "description")).toEqual({
    path: "description",
    before: '"Read orders."',
    after: '"Read orders now."',
  });
  expect(diffSpecs(base, base)).toEqual([]);
});

const snapshot = (toolName: string, hash: string): Toolbox.Snapshot => ({
  toolName,
  definition: {
    name: toolName,
    description: toolName,
    parameters: { type: "object" },
    strict: true,
  },
  hash,
});

it("reports added, removed and changed tool snapshots", () => {
  expect(
    diffTools(
      [snapshot("a", "1"), snapshot("b", "2")],
      [snapshot("a", "1"), snapshot("b", "3"), snapshot("c", "4")],
    ),
  ).toEqual([
    { toolName: "b", before: "2", after: "3" },
    { toolName: "c", before: null, after: "4" },
  ]);
  expect(diffTools([snapshot("gone", "9")], [])).toEqual([
    { toolName: "gone", before: "9", after: null },
  ]);
});

it("diffs a version against the previous one and handles the first version", () => {
  const current = {
    spec: { ...base, description: "Read orders now." },
    tools: [snapshot("a", "2")],
  };
  const previous = { spec: base, tools: [snapshot("a", "1")] };
  expect(diffVersions(previous, current)).toEqual({
    spec: [
      {
        path: "description",
        before: '"Read orders."',
        after: '"Read orders now."',
      },
    ],
    tools: [{ toolName: "a", before: "1", after: "2" }],
  });
  expect(diffVersions(undefined, current)).toEqual({ spec: [], tools: [] });
});

const reference = (
  agentID: string,
  version: number,
  tools: string[] = [],
): Toolbox.Reference => ({
  agentID,
  agentName: agentID,
  version,
  tools,
});

it("deduplicates repeated references for the same agent and version", () => {
  const merged = dedupeReferences([
    reference("agent-a", 2, ["orders_get"]),
    reference("agent-b", 2, []),
    reference("agent-a", 2, ["orders_get", "orders_list"]),
    reference("agent-a", 3, ["orders_get"]),
  ]);
  expect(merged).toEqual([
    reference("agent-a", 2, ["orders_get", "orders_list"]),
    reference("agent-b", 2, []),
    reference("agent-a", 3, ["orders_get"]),
  ]);
});

it("groups agent references by rollback impact without changing their pins", () => {
  const impact = rollbackImpact(
    [
      reference("current", 4),
      reference("target", 2),
      reference("other", 3),
      reference("current", 4, ["orders_get"]),
    ],
    4,
    2,
  );
  expect(impact).toMatchObject({
    currentPublished: 4,
    target: 2,
    atCurrentPublished: [{ agentID: "current", version: 4 }],
    alreadyAtTarget: [{ agentID: "target", version: 2 }],
    other: [{ agentID: "other", version: 3 }],
  });
  expect(impact.atCurrentPublished).toHaveLength(1);
  expect(impact.atCurrentPublished[0]?.tools).toEqual(["orders_get"]);

  const alreadyPublished = rollbackImpact(
    [reference("target", 2), reference("other", 3)],
    2,
    2,
  );
  expect(alreadyPublished).toMatchObject({
    atCurrentPublished: [],
    alreadyAtTarget: [{ agentID: "target", version: 2 }],
    other: [{ agentID: "other", version: 3 }],
  });
});

it("compares draft and published hashes only when a version is published", () => {
  expect(
    hashMatchState({
      draftHash: "a".repeat(64),
      publishedHash: null,
      publishedVersion: null,
    }),
  ).toBeUndefined();
  expect(
    hashMatchState({
      draftHash: "a".repeat(64),
      publishedHash: "a".repeat(64),
      publishedVersion: 2,
    }),
  ).toBe("matches");
  expect(
    hashMatchState({
      draftHash: "a".repeat(64),
      publishedHash: "b".repeat(64),
      publishedVersion: 2,
    }),
  ).toBe("different");
  expect(
    hashMatchState({
      draftHash: "a".repeat(64),
      publishedHash: null,
      publishedVersion: 2,
    }),
  ).toBeUndefined();
});

it("lists bumps at or above the computed one and applies them to a version", () => {
  expect(bumpsAtOrAbove("patch")).toEqual(["patch", "minor", "major"]);
  expect(bumpsAtOrAbove("minor")).toEqual(["minor", "major"]);
  expect(bumpsAtOrAbove("major")).toEqual(["major"]);
  expect(bumpSemver("1.2.3", "patch")).toBe("1.2.4");
  expect(bumpSemver("1.2.3", "minor")).toBe("1.3.0");
  expect(bumpSemver("1.2.3", "major")).toBe("2.0.0");
});
