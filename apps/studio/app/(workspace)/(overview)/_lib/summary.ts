import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Auth } from "@xone/contracts/auth";
import type { Catalog } from "@xone/contracts/catalog";
import type { McpReview } from "@xone/contracts/mcp-review";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";

import { isAdmin } from "@/app/_lib/roles";

export type OverviewInput = {
  user: Pick<Auth.User, "id" | "role">;
  agents: readonly AgentSpec.Detail[];
  toolboxes: readonly Toolbox.Summary[];
  registry: readonly Registry.Summary[];
  tools: readonly Catalog.Tool[];
  /** Admin-only review queue; omitted for contributors so the endpoint is never requested. */
  reviews?: readonly ToolboxReview.Record[];
};

export type BrokenAgent = {
  id: string;
  name: string;
  errorCount: number;
};

export type DraftToolbox = {
  id: string;
  name: string;
};

export type PendingReviewItem = {
  id: string;
  toolboxID: string;
  name: string;
  version?: number;
  submitterName?: string;
};

export type McpReviewItem = {
  name: string;
  server: string;
  prefix: string;
  mcpID: string;
  reviewState: Exclude<McpReview.State, "approved">;
};

export type OverviewSummary = {
  counts: {
    agents: number;
    toolboxes: number;
    registry: number;
    catalog: number;
  };
  brokenAgents: BrokenAgent[];
  draftToolboxes: DraftToolbox[];
  pendingReviews: PendingReviewItem[];
  mcpReviews: McpReviewItem[];
};

/** Maximum rows an overview attention card shows before summarizing the rest. */
export const OVERVIEW_MAX_ROWS = 5;

/** The visible rows for an overview card and the count hidden behind the "more" line. */
export function overviewRows<T>(items: readonly T[]): {
  shown: T[];
  more: number;
} {
  return {
    shown: items.slice(0, OVERVIEW_MAX_ROWS),
    more: Math.max(0, items.length - OVERVIEW_MAX_ROWS),
  };
}

function pendingReviews({
  user,
  toolboxes,
  reviews,
}: OverviewInput): PendingReviewItem[] {
  if (isAdmin(user)) {
    const names = new Map(
      toolboxes.map((toolbox) => [toolbox.id, toolbox.name]),
    );
    return (reviews ?? [])
      .filter((review) => review.state === "pending")
      .map((review) => ({
        id: review.id,
        toolboxID: review.toolboxID,
        name: names.get(review.toolboxID) ?? review.toolboxID,
        version: review.version,
        submitterName: review.submitterName,
      }));
  }
  return toolboxes
    .filter(
      (toolbox) =>
        toolbox.ownerID === user.id && toolbox.reviewState === "pending",
    )
    .map((toolbox) => ({
      id: toolbox.id,
      toolboxID: toolbox.id,
      name: toolbox.name,
      version: toolbox.draftVersion,
    }));
}

/** Derives the Overview counts and attention lists for the signed-in role. */
export function summarizeOverview(input: OverviewInput): OverviewSummary {
  const brokenAgents = input.agents
    .filter((agent) => agent.errors.length > 0)
    .map((agent) => ({
      id: agent.spec.id,
      name: agent.spec.name,
      errorCount: agent.errors.length,
    }));
  const draftToolboxes = input.toolboxes
    .filter((toolbox) => toolbox.publishedVersion === null)
    .map((toolbox) => ({ id: toolbox.id, name: toolbox.name }));
  const mcpReviews = input.tools.flatMap((tool) => {
    if (tool.source.type !== "mcp" || tool.review.state === "approved") {
      return [];
    }
    return [
      {
        name: tool.name,
        server: tool.source.mcpName,
        prefix: tool.source.prefix,
        mcpID: tool.source.mcpID,
        reviewState: tool.review.state,
      },
    ];
  });

  return {
    counts: {
      agents: input.agents.length,
      toolboxes: input.toolboxes.length,
      registry: input.registry.length,
      catalog: input.tools.length,
    },
    brokenAgents,
    draftToolboxes,
    pendingReviews: pendingReviews(input),
    mcpReviews,
  };
}
