import type { Auth } from "@xone/contracts/auth";
import { ToolboxReview } from "@xone/contracts/toolbox-review";

import { toIssues, type Issues } from "../lib/issues";

export type RoleUser = Pick<Auth.User, "id" | "role">;
type OwnerCarrier = { ownerID: string | null };
type ReviewStateCarrier = OwnerCarrier & {
  reviewState?: ToolboxReview.State | null;
};

export const isAdmin = (user: RoleUser) => user.role === "admin";

export const ownsToolbox = (
  user: RoleUser,
  ownerID: string | null | undefined,
) => ownerID !== null && ownerID !== undefined && ownerID === user.id;

export const canManageToolbox = (
  user: RoleUser,
  ownerID: string | null | undefined,
) => isAdmin(user) || ownsToolbox(user, ownerID);

/** Mirrors the server rule: admins publish legacy or admin-owned toolboxes directly. */
export function canDirectPublish(
  user: RoleUser,
  toolbox: OwnerCarrier | undefined,
): boolean {
  if (!toolbox) return false;
  return (
    isAdmin(user) && (toolbox.ownerID === null || toolbox.ownerID === user.id)
  );
}

export const canRollback = canDirectPublish;

/** Contributors submit only their own toolbox and only when no review is pending. */
export function canSubmit(
  user: RoleUser,
  toolbox: ReviewStateCarrier | undefined,
): boolean {
  if (!toolbox || isAdmin(user)) return false;
  if (!ownsToolbox(user, toolbox.ownerID)) return false;
  return toolbox.reviewState !== "pending";
}

/** Admins decide any pending review. */
export function canApprove(
  user: RoleUser,
  review: Pick<ToolboxReview.Record, "state"> | null | undefined,
): boolean {
  return isAdmin(user) && review?.state === "pending";
}

export function reviewStateColor(
  state: ToolboxReview.State | null | undefined,
): "green" | "red" | "yellow" | "gray" {
  switch (state) {
    case "approved":
      return "green";
    case "rejected":
      return "red";
    case "pending":
      return "yellow";
    default:
      return "gray";
  }
}

export type ReviewExpectation = {
  draftVersion?: number;
  publishedVersion?: number | null;
};

function noteField(note: string): { note?: string } {
  const trimmed = note.trim();
  return trimmed ? { note: trimmed } : {};
}

export function submitReviewInput(
  note: string,
  expected: ReviewExpectation,
): { input: ToolboxReview.SubmitInput } | { issues: Issues } {
  const parsed = ToolboxReview.SubmitInput.safeParse({
    ...noteField(note),
    expectedDraftVersion: expected.draftVersion,
    ...(expected.publishedVersion === undefined
      ? {}
      : { expectedPublishedVersion: expected.publishedVersion }),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function decideReviewInput(
  note: string,
  expected: ReviewExpectation,
): { input: ToolboxReview.DecideInput } | { issues: Issues } {
  const parsed = ToolboxReview.DecideInput.safeParse({
    ...noteField(note),
    expectedDraftVersion: expected.draftVersion,
    ...(expected.publishedVersion === undefined
      ? {}
      : { expectedPublishedVersion: expected.publishedVersion }),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** Queue decisions compare against the reviewed draft version and leave published unset. */
export function queueDecisionInput(
  review: Pick<ToolboxReview.Record, "version">,
  note: string,
): { input: ToolboxReview.DecideInput } | { issues: Issues } {
  return decideReviewInput(note, { draftVersion: review.version });
}
