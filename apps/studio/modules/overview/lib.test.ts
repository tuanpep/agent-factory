import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Catalog } from "@xone/contracts/catalog";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { expect, it } from "vitest";

import { pendingReviewCount, summarizeOverview } from "./lib";

const agent = (id: string, errors: AgentSpec.FieldError[] = []) =>
  ({
    spec: { id, name: id },
    errors,
  }) as unknown as AgentSpec.Detail;

const toolbox = (
  id: string,
  publishedVersion: number | null,
  reviewState: ToolboxReview.State | null = null,
) =>
  ({
    id,
    name: id,
    publishedVersion,
    reviewState,
  }) as unknown as Toolbox.Summary;

const tool = (name: string, sourceType: "mcp" | "toolbox", state: string) =>
  ({
    name,
    source: { type: sourceType },
    review: { state },
  }) as unknown as Catalog.Tool;

const review = (id: string) =>
  ({ id, state: "pending" }) as unknown as ToolboxReview.Record;

it("summarizes attention items from the existing endpoints", () => {
  const summary = summarizeOverview({
    agents: [agent("ok"), agent("broken", [{ path: [], message: "bad" }])],
    toolboxes: [
      toolbox("draft", null),
      toolbox("published", 2),
      toolbox("waiting", 1, "pending"),
    ],
    tools: [
      tool("mcp_changed", "mcp", "changed"),
      tool("mcp_pending", "mcp", "pending"),
      tool("mcp_ok", "mcp", "approved"),
      tool("tbx_ok", "toolbox", "approved"),
    ],
    pendingReviews: [review("rev_1")],
  });

  expect(summary.brokenAgents.map((item) => item.spec.id)).toEqual(["broken"]);
  expect(summary.unpublishedToolboxes.map((item) => item.id)).toEqual([
    "draft",
  ]);
  expect(summary.pendingReviewToolboxes.map((item) => item.id)).toEqual([
    "waiting",
  ]);
  expect(summary.pendingReviews.map((item) => item.id)).toEqual(["rev_1"]);
  expect(summary.mcpNeedsReview.map((item) => item.name)).toEqual([
    "mcp_changed",
    "mcp_pending",
  ]);
});

it("counts pending reviews from the admin queue or own toolboxes", () => {
  const summary = summarizeOverview({
    agents: [],
    toolboxes: [toolbox("waiting", 1, "pending")],
    tools: [],
    pendingReviews: [review("rev_1"), review("rev_2")],
  });
  expect(pendingReviewCount(summary, "admin")).toBe(2);
  expect(pendingReviewCount(summary, "contributor")).toBe(1);
  expect(
    pendingReviewCount(
      summarizeOverview({ agents: [], toolboxes: [], tools: [] }),
      "contributor",
    ),
  ).toBe(0);
});
