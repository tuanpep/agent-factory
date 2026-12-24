import { AgentSpec } from "@xone/contracts/agent-spec";
import type { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import { resolveSelector, selectorText, usageEntries } from "./version-usage";

const STAMP = "2026-01-01T00:00:00.000Z";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000011";

function version(
  build: number,
  semver: Toolbox.SemVer,
  overrides: Partial<Toolbox.VersionSummary> = {},
): Toolbox.VersionSummary {
  return {
    id: TOOLBOX_ID as Toolbox.VersionSummary["id"],
    version: build,
    semver,
    build,
    status: "published",
    hash: "a".repeat(64),
    note: null,
    revertedFrom: null,
    deprecatedAt: null,
    yankedAt: null,
    createdAt: STAMP,
    publishedAt: STAMP,
    ...overrides,
  };
}

const versions = [
  version(1, "1.0.0"),
  version(2, "1.1.0"),
  version(3, "1.2.0", { yankedAt: STAMP }),
  version(4, "0.3.0", { deprecatedAt: STAMP }),
];

it("resolves selectors like the compiler and keeps legacy build text", () => {
  expect(resolveSelector("^1.0", versions)).toMatchObject({
    semver: "1.1.0",
    build: 2,
  });
  expect(resolveSelector("~1.2", versions)).toBeUndefined();
  expect(resolveSelector(4, versions)).toMatchObject({
    semver: "0.3.0",
    build: 4,
    deprecatedAt: STAMP,
  });
  expect(resolveSelector("stable", versions)).toBeUndefined();
  expect(selectorText(2)).toBe("v2");
  expect(selectorText("^1.0")).toBe("^1.0");
});

it("lists agent usage with the stored range and current resolution", () => {
  const agents = [
    {
      spec: AgentSpec.Info.parse({
        id: AGENT_ID,
        name: "orders-agent",
        tools: [
          { toolbox: TOOLBOX_ID, version: "^1.0", tools: ["orders_get"] },
        ],
      }),
      errors: [],
      revision: 1,
    },
  ];
  expect(usageEntries(TOOLBOX_ID, agents, versions)).toEqual([
    {
      agentID: AGENT_ID,
      agentName: "orders-agent",
      selector: "^1.0",
      resolution: {
        semver: "1.1.0",
        build: 2,
        deprecatedAt: null,
        yankedAt: null,
      },
      tools: ["orders_get"],
    },
  ]);
});
