import type { Auth } from "@xone/contracts/auth";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";

import { mayBuild } from "./workspace-scope";

export type RoleUser = Pick<Auth.User, "id" | "role">;
export type ToolboxOwner = { ownerID: string | null };
export type ToolboxReviewState = ToolboxOwner & {
  reviewState?: ToolboxReview.State | null;
};

export const isAdmin = (user: RoleUser): boolean => user.role === "admin";

export const ownsToolbox = (
  user: RoleUser,
  ownerID: string | null | undefined,
): boolean => ownerID !== null && ownerID !== undefined && ownerID === user.id;

export const canManageToolbox = (
  user: RoleUser,
  ownerID: string | null | undefined,
): boolean => isAdmin(user) || (ownsToolbox(user, ownerID) && mayBuild(user));

/** Mirrors the server: admins publish legacy or admin-owned toolboxes directly; contributor-owned need review. */
export function canDirectPublish(
  user: RoleUser,
  toolbox: ToolboxOwner | null | undefined,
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
  toolbox: ToolboxReviewState | null | undefined,
): boolean {
  if (!toolbox || isAdmin(user)) return false;
  return (
    canManageToolbox(user, toolbox.ownerID) && toolbox.reviewState !== "pending"
  );
}

/** Admins decide any pending review. */
export function canApprove(
  user: RoleUser,
  review: Pick<ToolboxReview.Record, "state"> | null | undefined,
): boolean {
  return isAdmin(user) && review?.state === "pending";
}
