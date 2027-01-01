import { Approval } from "@xone/contracts/approval";

export const APPROVAL_STATES = Approval.State.options;
export const DEFAULT_APPROVAL_FILTER = "pending" as const;

export type ApprovalFilter = Approval.State | "all";

export function isApprovalFilter(
  value: string | null,
): value is ApprovalFilter {
  return value === "all" || APPROVAL_STATES.includes(value as Approval.State);
}

export function parseApprovalFilter(params: URLSearchParams): ApprovalFilter {
  const state = params.get("state");
  return isApprovalFilter(state) ? state : DEFAULT_APPROVAL_FILTER;
}

export function approvalQueueQuery(filter: ApprovalFilter): Approval.ListQuery {
  return { state: filter };
}

export function toApprovalSearch(filter: ApprovalFilter): string {
  return filter === DEFAULT_APPROVAL_FILTER
    ? ""
    : new URLSearchParams({ state: filter }).toString();
}

export function subjectHref(item: Approval.Item): string {
  if (item.kind === "agent") return `/agents/${item.subjectID}`;
  if (item.kind === "promotion") return `/promotions/${item.id}`;
  if (item.kind === "hiring") return "/admin/approvals";
  if (item.kind === "library") return `/registry/${item.subjectID}`;
  if (item.kind === "access") return `/agents/${item.subjectID}`;
  return `/toolboxes/${item.subjectID}?tab=versions`;
}
