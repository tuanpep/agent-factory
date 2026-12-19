"use client";

import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useCallback } from "react";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import { reviewQueueQuery, type ReviewFilter } from "./queue";

const loadToolboxes = () => client.toolbox.list();

export function useReviewToolboxes() {
  return useResource(Keys.toolbox.list, loadToolboxes);
}

export function useReviewQueue(filter: ReviewFilter) {
  const load = useCallback(
    () => client.review.queue(reviewQueueQuery(filter)),
    [filter],
  );
  return useResource(Keys.review.queue(filter), load);
}

export function invalidateReviewDecision(): void {
  invalidateEvent("toolbox.reviewDecided");
}

export async function approveReview(
  toolboxID: string,
  reviewID: string,
  input: ToolboxReview.DecideInput,
) {
  const saved = await client.toolbox.approve(toolboxID, reviewID, input);
  invalidateEvent("toolbox.reviewDecided");
  return saved;
}

export async function rejectReview(
  toolboxID: string,
  reviewID: string,
  input: ToolboxReview.DecideInput,
) {
  const saved = await client.toolbox.reject(toolboxID, reviewID, input);
  invalidateEvent("toolbox.reviewDecided");
  return saved;
}
