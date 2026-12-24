import type { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";

import { toIssues, type Issues } from "@/app/_lib/issues";
import { readParam } from "@/app/_lib/list-search";

export const REVIEW_STATES = [
  "pending",
  "approved",
  "rejected",
  "superseded",
] as const;
export const REVIEW_FILTERS = [...REVIEW_STATES, "all"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];
export const DEFAULT_REVIEW_FILTER: ReviewFilter = "pending";

/** Validates the URL state filter; unknown or missing values fall back to pending. */
export function parseReviewFilter(params: URLSearchParams): ReviewFilter {
  const value = readParam(params, "state");
  return isReviewFilter(value) ? value : DEFAULT_REVIEW_FILTER;
}

export function isReviewFilter(value: unknown): value is ReviewFilter {
  return (
    typeof value === "string" &&
    (REVIEW_FILTERS as readonly string[]).includes(value)
  );
}

/** Serializes the state filter; the default pending filter is omitted from the URL. */
export function toReviewSearch(filter: ReviewFilter): string {
  return filter === DEFAULT_REVIEW_FILTER
    ? ""
    : new URLSearchParams({ state: filter }).toString();
}

/** API query for the queue: `all` omits the state filter. */
export function reviewQueueQuery(
  filter: ReviewFilter,
): ToolboxReview.ListQuery {
  return filter === "all" ? {} : { state: filter };
}

/** Queue decisions compare against the reviewed draft version and leave published unset. */
export function queueDecisionInput(
  review: Pick<ToolboxReview.Record, "version">,
  note: string,
): { input: ToolboxReview.DecideInput } | { issues: Issues } {
  const trimmed = note.trim();
  const parsed = ToolboxReview.DecideInput.safeParse({
    ...(trimmed ? { note: trimmed } : {}),
    expectedDraftVersion: review.version,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export type ToolboxSummaryIndex = ReadonlyMap<string, Toolbox.Summary>;

/** Indexes toolbox summaries by ID so queue rows can join them in one pass. */
export function indexToolboxes(
  toolboxes: readonly Toolbox.Summary[],
): ToolboxSummaryIndex {
  return new Map(toolboxes.map((toolbox) => [toolbox.id, toolbox]));
}

export type ReviewToolboxView = {
  /** The joined summary, or undefined when the toolbox is missing from the list. */
  summary: Toolbox.Summary | undefined;
  /** Always usable: the toolbox name, or its ID when the summary is missing. */
  name: string;
  /** Prefix, or null when the summary is missing. */
  prefix: string | null;
  /** Owner name, falling back to the owner ID; null when unowned or missing. */
  owner: string | null;
};

/** Resolves a queue row's toolbox, falling back to its IDs when the summary is gone. */
export function reviewToolbox(
  index: ToolboxSummaryIndex,
  toolboxID: string,
): ReviewToolboxView {
  const summary = index.get(toolboxID);
  if (!summary) {
    return { summary: undefined, name: toolboxID, prefix: null, owner: null };
  }
  return {
    summary,
    name: summary.name,
    prefix: summary.prefix,
    owner: summary.ownerName ?? summary.ownerID ?? null,
  };
}

export type ReviewQueueRow = {
  review: ToolboxReview.Record;
  toolbox: ReviewToolboxView;
};

/** Joins queue reviews with their toolbox summaries, keeping rows whose toolbox is missing. */
export function joinReviewQueue(
  index: ToolboxSummaryIndex,
  reviews: readonly ToolboxReview.Record[],
): ReviewQueueRow[] {
  return reviews.map((review) => ({
    review,
    toolbox: reviewToolbox(index, review.toolboxID),
  }));
}

/** Change request reviews open the Changes tab at that change request; draft reviews open Versions. */
export function reviewHref(
  review: Pick<ToolboxReview.Record, "toolboxID" | "changeID">,
): string {
  const base = `/toolboxes/${review.toolboxID}`;
  if (review.changeID === undefined) return `${base}?tab=versions`;
  return `${base}?tab=changes&change=${encodeURIComponent(review.changeID)}`;
}
