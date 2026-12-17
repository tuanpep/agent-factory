import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Auth } from "@xone/contracts/auth";
import type { Catalog } from "@xone/contracts/catalog";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";

export type OverviewInput = {
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  tools: Catalog.Tool[];
  /** Only fetched for admins. */
  pendingReviews?: ToolboxReview.Record[];
};

export type OverviewSummary = {
  brokenAgents: AgentSpec.Detail[];
  unpublishedToolboxes: Toolbox.Summary[];
  pendingReviewToolboxes: Toolbox.Summary[];
  pendingReviews: ToolboxReview.Record[];
  mcpNeedsReview: Catalog.Tool[];
};

export function summarizeOverview(input: OverviewInput): OverviewSummary {
  return {
    brokenAgents: input.agents.filter((agent) => agent.errors.length > 0),
    unpublishedToolboxes: input.toolboxes.filter(
      (toolbox) => toolbox.publishedVersion === null,
    ),
    pendingReviewToolboxes: input.toolboxes.filter(
      (toolbox) => toolbox.reviewState === "pending",
    ),
    pendingReviews: input.pendingReviews ?? [],
    mcpNeedsReview: input.tools.filter(
      (tool) => tool.source.type === "mcp" && tool.review.state !== "approved",
    ),
  };
}

/** Admins see the review queue; contributors see their own toolboxes awaiting review. */
export function pendingReviewCount(
  summary: OverviewSummary,
  role: Auth.User["role"],
): number {
  return role === "admin"
    ? summary.pendingReviews.length
    : summary.pendingReviewToolboxes.length;
}
