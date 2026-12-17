import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import { diffSpecs, diffTools, rollbackImpact } from "./toolbox-diff";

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

it("reports added, removed and changed tool snapshots", () => {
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
  expect(
    diffTools(
      [snapshot("a", "1"), snapshot("b", "2")],
      [snapshot("a", "1"), snapshot("b", "3"), snapshot("c", "4")],
    ),
  ).toEqual([
    { toolName: "b", before: "2", after: "3" },
    { toolName: "c", before: null, after: "4" },
  ]);
  expect(
    diffTools([snapshot("gone", "9")], []),
  ).toEqual([{ toolName: "gone", before: "9", after: null }]);
});

it("groups agent references by rollback impact without changing their pins", () => {
  const reference = (
    agentID: string,
    version: number,
  ): Toolbox.Reference => ({
    agentID,
    agentName: agentID,
    version,
    tools: [],
  });
  const impact = rollbackImpact(
    [reference("current", 4), reference("target", 2), reference("other", 3)],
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
