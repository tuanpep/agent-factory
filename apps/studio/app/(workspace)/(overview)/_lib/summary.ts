import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Auth } from "@xone/contracts/auth";
import type { Catalog } from "@xone/contracts/catalog";
import type { Registry } from "@xone/contracts/registry";
import type { Run } from "@xone/contracts/run";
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
};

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
  };
}

/** How far back a failed run still asks for attention. The page states this window. */
export const FAILED_RUN_DAYS = 7;

export type FailedRun = {
  id: string;
  agent: string;
  status: Run.Status;
  stopReason?: Run.StopReason;
  /** When it ended, or when it started if the end was not recorded. */
  at: string;
};

export type RunSummary = {
  /** Top-level runs started since local midnight. */
  today: number;
  /** Of today's runs, those that ended: the sample behind the success rate. */
  finished: number;
  succeeded: number;
  /** Top-level runs that failed within the window, newest first. */
  failed: FailedRun[];
};

/** Completed, with an answer the agent's completion rules accepted. */
function succeeded(run: Run.Info) {
  return (
    run.status === "completed" &&
    run.stopReason !== "criteria_unmet" &&
    run.stopReason !== "criteria_unverified" &&
    run.stopReason !== "output_limit"
  );
}

/**
 * Derives the run figures of the Overview. Child usage and outcomes are folded into the parent, so only top-level
 * runs count. A run someone stopped (`aborted`) is not a success, but it is not a failure to look into either.
 */
export function summarizeRuns(
  runs: readonly Run.Info[],
  now: Date,
): RunSummary {
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const since = now.getTime() - FAILED_RUN_DAYS * 24 * 60 * 60 * 1000;
  const topLevel = runs.filter((run) => run.parentRunID === null);
  const today = topLevel.filter(
    (run) => Date.parse(run.createdAt) >= startOfDay,
  );
  const finished = today.filter((run) => run.status !== "running");
  const failed = topLevel
    .flatMap((run) => {
      const { id, agent, status, stopReason } = run;
      const at = run.finishedAt ?? run.createdAt;
      if (status === "running" || status === "aborted") return [];
      if (succeeded(run) || Date.parse(at) < since) return [];
      return [{ id, agent, status, stopReason, at }];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return {
    today: today.length,
    finished: finished.length,
    succeeded: finished.filter(succeeded).length,
    failed,
  };
}

export type AttentionSource = {
  data: unknown;
  error: unknown;
  rows: readonly unknown[];
};

/**
 * What to say when the shown part of the attention list is empty. `clear` is only said when every source loaded and
 * none has anything, so a failed or pending request never reads as good news.
 */
export function attentionNotice(
  all: readonly AttentionSource[],
  shown: readonly AttentionSource[],
): "clear" | "filtered" | undefined {
  const known = ({ data, error }: AttentionSource) =>
    data !== undefined && error === undefined;
  if (!shown.every((source) => known(source) && !source.rows.length)) return;
  if (all.every((source) => known(source) && !source.rows.length))
    return "clear";
  return shown.length < all.length ? "filtered" : undefined;
}
