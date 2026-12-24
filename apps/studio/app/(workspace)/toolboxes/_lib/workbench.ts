import type { Toolbox } from "@xone/contracts/toolbox";

import {
  canApprove,
  canDirectPublish,
  canSubmit,
  isAdmin,
  type RoleUser,
} from "@/app/_lib/roles";
import { hashMatchState } from "./toolbox-diff";

export type PrimaryAction = "save" | "review" | "publish" | "submit";

/** The one next step for this person; undefined when nothing is waiting on them. */
export function primaryAction({
  user,
  detail,
  dirty,
  canManage,
}: {
  user: RoleUser;
  detail: Toolbox.Detail | undefined;
  dirty: boolean;
  canManage: boolean;
}): PrimaryAction | undefined {
  if (!detail) return "save";
  if (dirty && canManage) return "save";
  if (detail.review && canApprove(user, detail.review)) return "review";
  if (hashMatchState(detail) === "matches") return undefined;
  if (canManage && canDirectPublish(user, detail)) return "publish";
  return canSubmit(user, detail) ? "submit" : undefined;
}

export type StatusPart =
  | "new"
  | "unpublished"
  | "matches"
  | "different"
  | "pending"
  | "rejected"
  | "needsApproval"
  | "ownerOnly"
  | "adminOnly";

/** What is live, where review stands, and who can move a changed draft on. Mirrors the server's publish rules. */
export function statusParts(
  user: RoleUser,
  detail: Toolbox.Detail | undefined,
): StatusPart[] {
  if (!detail) return ["new"];
  const match = hashMatchState(detail);
  const live = match ?? "unpublished";
  if (detail.reviewState === "pending") return [live, "pending"];
  const review: StatusPart[] =
    detail.reviewState === "rejected" ? ["rejected"] : [];
  if (match === "matches" || canDirectPublish(user, detail))
    return [live, ...review];
  const next: StatusPart = canSubmit(user, detail)
    ? "needsApproval"
    : detail.ownerID === null
      ? "adminOnly"
      : isAdmin(user) || detail.ownerID !== user.id
        ? "ownerOnly"
        : "needsApproval";
  return [live, ...review, next];
}
