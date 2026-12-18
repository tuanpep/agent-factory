import { AgentSpec } from "@xone/contracts/agent-spec";
import { Catalog } from "@xone/contracts/catalog";
import type { McpReview } from "@xone/contracts/mcp-review";
import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { expect, it } from "vitest";

import { overviewRows, summarizeOverview } from "./summary";

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const OTHER_TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000006";
const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000007";
const REVIEW_ID_2 = "tbr_01900000-0000-7000-8000-000000000009";
const REVIEW_ID_3 = "tbr_01900000-0000-7000-8000-000000000010";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000008";
const STAMP = "2026-01-01T00:00:00.000Z";

const admin = { id: ADMIN_ID, role: "admin" as const };
const alice = { id: ALICE_ID, role: "contributor" as const };

function agent(
  id: string,
  name: string,
  errors: AgentSpec.FieldError[] = [],
): AgentSpec.Detail {
  return {
    spec: AgentSpec.Info.parse({ id, name }),
    errors,
  };
}

function toolbox(
  id: string,
  name: string,
  overrides: Partial<Toolbox.Summary> = {},
): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id,
    name,
    description: "",
    category: "common",
    prefix: "tools",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
    ...overrides,
  });
}

function registryItem(id: string, name: string): Registry.Summary {
  return Registry.Summary.parse({
    id,
    kind: "prompt",
    name,
    category: "common",
    description: "",
    updatedAt: STAMP,
  });
}

function tool(
  name: string,
  source: Catalog.Source,
  state: McpReview.State = "approved",
): Catalog.Tool {
  return Catalog.Tool.parse({
    name,
    description: "",
    parameters: {},
    strict: false,
    source,
    version: source.type === "toolbox" ? 1 : null,
    risk: "read",
    category: "common",
    pin: { sourceID: "src", toolName: name, definitionHash: "hash" },
    review: {
      state,
      baselineHash: null,
      currentHash: "hash",
      reviewedAt: null,
    },
    permission: { default: "allow", patterns: [] },
  });
}

function mcpSource(mcpID = MCP_ID): Catalog.Source {
  return {
    type: "mcp",
    mcpID,
    mcpName: "GitHub",
    prefix: "gh",
    remoteName: "search",
  };
}

function toolboxSource(): Catalog.Source {
  return {
    type: "toolbox",
    toolboxID: TOOLBOX_ID,
    toolboxVersion: 1,
    toolboxName: "Orders",
    sourceID: "orders",
  };
}

function review(
  overrides: Partial<ToolboxReview.Record> = {},
): ToolboxReview.Record {
  return ToolboxReview.Record.parse({
    id: REVIEW_ID,
    toolboxID: TOOLBOX_ID,
    version: 2,
    hash: "hash",
    submitterID: ALICE_ID,
    submitterName: "Alice",
    state: "pending",
    note: null,
    decisionNote: null,
    reviewerID: null,
    reviewerName: null,
    publishedVersion: null,
    createdAt: STAMP,
    decidedAt: null,
    ...overrides,
  });
}

it("counts agents, toolboxes, registry items and catalog tools", () => {
  const summary = summarizeOverview({
    user: admin,
    agents: [agent(AGENT_ID, "one"), agent(AGENT_ID, "two")],
    toolboxes: [
      toolbox(TOOLBOX_ID, "a"),
      toolbox(OTHER_TOOLBOX_ID, "b"),
      toolbox(OTHER_TOOLBOX_ID, "c"),
    ],
    registry: [
      registryItem("pol_1", "one"),
      registryItem("pol_2", "two"),
      registryItem("pol_3", "three"),
      registryItem("pol_4", "four"),
    ],
    tools: [
      tool("a", mcpSource()),
      tool("b", mcpSource()),
      tool("c", mcpSource()),
      tool("d", mcpSource()),
      tool("e", mcpSource()),
    ],
  });
  expect(summary.counts).toEqual({
    agents: 2,
    toolboxes: 3,
    registry: 4,
    catalog: 5,
  });
});

it("lists only agents with validation errors", () => {
  const summary = summarizeOverview({
    user: alice,
    agents: [
      agent(AGENT_ID, "healthy"),
      agent(AGENT_ID, "broken", [
        { path: ["tools", 0], message: "Missing toolbox" },
        { path: ["prompt"], message: "Prompt is required" },
      ]),
    ],
    toolboxes: [],
    registry: [],
    tools: [],
  });
  expect(summary.brokenAgents).toEqual([
    { id: AGENT_ID, name: "broken", errorCount: 2 },
  ]);
});

it("lists only toolboxes without a published version", () => {
  const summary = summarizeOverview({
    user: alice,
    agents: [],
    toolboxes: [
      toolbox(TOOLBOX_ID, "draft", { publishedVersion: null }),
      toolbox(OTHER_TOOLBOX_ID, "published", { publishedVersion: 3 }),
    ],
    registry: [],
    tools: [],
  });
  expect(summary.draftToolboxes).toEqual([{ id: TOOLBOX_ID, name: "draft" }]);
});

it("uses the admin review queue and toolbox names for pending reviews", () => {
  const summary = summarizeOverview({
    user: admin,
    agents: [],
    toolboxes: [
      toolbox(TOOLBOX_ID, "Orders"),
      toolbox(OTHER_TOOLBOX_ID, "Own pending", {
        ownerID: ADMIN_ID,
        reviewState: "pending",
      }),
    ],
    registry: [],
    tools: [],
    reviews: [
      review(),
      review({ id: REVIEW_ID_2, state: "approved" }),
      review({ id: REVIEW_ID_3, toolboxID: OTHER_TOOLBOX_ID }),
    ],
  });
  expect(summary.pendingReviews).toEqual([
    {
      id: REVIEW_ID,
      toolboxID: TOOLBOX_ID,
      name: "Orders",
      version: 2,
      submitterName: "Alice",
    },
    {
      id: REVIEW_ID_3,
      toolboxID: OTHER_TOOLBOX_ID,
      name: "Own pending",
      version: 2,
      submitterName: "Alice",
    },
  ]);
});

it("gives contributors only their own pending toolboxes and ignores the queue", () => {
  const summary = summarizeOverview({
    user: alice,
    agents: [],
    toolboxes: [
      toolbox(TOOLBOX_ID, "Alice pending", {
        ownerID: ALICE_ID,
        reviewState: "pending",
        draftVersion: 4,
      }),
      toolbox(OTHER_TOOLBOX_ID, "Bob pending", {
        ownerID: BOB_ID,
        reviewState: "pending",
      }),
      toolbox(OTHER_TOOLBOX_ID, "Legacy pending", {
        ownerID: null,
        reviewState: "pending",
      }),
      toolbox(OTHER_TOOLBOX_ID, "Alice approved", {
        ownerID: ALICE_ID,
        reviewState: "approved",
      }),
    ],
    registry: [],
    tools: [],
    reviews: [review()],
  });
  expect(summary.pendingReviews).toEqual([
    {
      id: TOOLBOX_ID,
      toolboxID: TOOLBOX_ID,
      name: "Alice pending",
      version: 4,
    },
  ]);
});

it("truncates attention rows to five and reports the remaining count", () => {
  expect(overviewRows([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: 0 });
  expect(overviewRows([1, 2, 3, 4, 5, 6, 7])).toEqual({
    shown: [1, 2, 3, 4, 5],
    more: 2,
  });
});

it("lists non-approved MCP tools with their server and registry item", () => {
  const summary = summarizeOverview({
    user: alice,
    agents: [],
    toolboxes: [],
    registry: [],
    tools: [
      tool("gh_approved", mcpSource(), "approved"),
      tool("gh_changed", mcpSource(), "changed"),
      tool("gh_pending", mcpSource(), "pending"),
      tool("orders_list", toolboxSource(), "changed"),
    ],
  });
  expect(summary.mcpReviews).toEqual([
    {
      name: "gh_changed",
      server: "GitHub",
      prefix: "gh",
      mcpID: MCP_ID,
      reviewState: "changed",
    },
    {
      name: "gh_pending",
      server: "GitHub",
      prefix: "gh",
      mcpID: MCP_ID,
      reviewState: "pending",
    },
  ]);
});
