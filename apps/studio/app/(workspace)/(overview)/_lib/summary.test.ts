import { AgentSpec } from "@xone/contracts/agent-spec";
import { Catalog } from "@xone/contracts/catalog";
import { Registry } from "@xone/contracts/registry";
import type { Run } from "@xone/contracts/run";
import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { expect, it } from "vitest";

import { attentionNotice, summarizeOverview, summarizeRuns } from "./summary";

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const OTHER_TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000006";
const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000007";
const REVIEW_ID_2 = "tbr_01900000-0000-7000-8000-000000000009";
const REVIEW_ID_3 = "tbr_01900000-0000-7000-8000-000000000010";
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
    revision: 1,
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

function tool(name: string, source: Catalog.Source): Catalog.Tool {
  return Catalog.Tool.parse({
    name,
    description: "",
    parameters: {},
    strict: false,
    source,
    version: 1,
    risk: "read",
    category: "common",
    pin: { sourceID: "src", toolName: name, definitionHash: "hash" },
    permission: { default: "allow", patterns: [] },
  });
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
      tool("a", toolboxSource()),
      tool("b", toolboxSource()),
      tool("c", toolboxSource()),
      tool("d", toolboxSource()),
      tool("e", toolboxSource()),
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

// Local noon, so "today" does not depend on the time zone of the machine.
const NOW = new Date(2026, 0, 15, 12);
const ago = (hours: number) =>
  new Date(NOW.getTime() - hours * 60 * 60 * 1000).toISOString();

function run(id: string, overrides: Partial<Run.Info> = {}): Run.Info {
  return {
    id,
    task: "task",
    agentID: AGENT_ID,
    agent: "one",
    model: "model",
    parentRunID: null,
    sessionID: null,
    status: "completed",
    createdAt: ago(1),
    finishedAt: ago(1),
    answer: "done",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    ...overrides,
  };
}

it("lists recent top-level failures, newest first", () => {
  const { failed } = summarizeRuns(
    [
      run("older", { status: "failed", finishedAt: ago(48) }),
      run("newer", { status: "budget_exceeded" }),
      run("flagged", { stopReason: "criteria_unmet", finishedAt: ago(2) }),
      run("ok"),
      run("stopped", { status: "aborted" }),
      run("live", { status: "running", finishedAt: null }),
      run("child", { status: "failed", parentRunID: "newer" }),
      run("stale", { status: "failed", finishedAt: ago(7 * 24 + 1) }),
      run("unrecorded", {
        status: "interrupted",
        createdAt: ago(3),
        finishedAt: null,
      }),
    ],
    NOW,
  );
  expect(failed.map(({ id }) => id)).toEqual([
    "newer",
    "flagged",
    "unrecorded",
    "older",
  ]);
});

it("counts today's finished top-level runs as the success sample", () => {
  const summary = summarizeRuns(
    [
      run("ok"),
      run("flagged", { stopReason: "criteria_unverified" }),
      run("stopped", { status: "aborted" }),
      run("live", { status: "running", finishedAt: null }),
      run("child", { parentRunID: "ok" }),
      run("yesterday", { createdAt: ago(24), finishedAt: ago(24) }),
    ],
    NOW,
  );
  expect(summary).toMatchObject({ today: 4, finished: 3, succeeded: 1 });
});

it("says all clear only when every source loaded without error and is empty", () => {
  const empty = { data: [], error: undefined, rows: [] };
  const found = { ...empty, rows: ["run"] };
  const failed = { ...empty, error: new Error("offline") };
  const loading = { ...empty, data: undefined };

  expect(attentionNotice([empty, empty], [empty, empty])).toBe("clear");
  expect(attentionNotice([empty, failed], [empty, failed])).toBeUndefined();
  expect(attentionNotice([empty, loading], [empty, loading])).toBeUndefined();
  expect(attentionNotice([found, empty], [found, empty])).toBeUndefined();
  expect(attentionNotice([found, empty], [empty])).toBe("filtered");
  expect(attentionNotice([failed, empty], [empty])).toBe("filtered");
  expect(attentionNotice([empty, empty], [empty])).toBe("clear");
});
