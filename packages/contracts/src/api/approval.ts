export * as ApprovalRoutes from "./approval"

import { z } from "zod"

import { Approval } from "../approval"

export const approval = {
  list: {
    method: "GET",
    path: "/api/approvals",
    query: Approval.ListQuery,
    response: z.array(Approval.Item),
  },
  get: {
    method: "GET",
    path: "/api/approvals/:approvalID",
    response: Approval.Item,
  },
  approve: {
    method: "POST",
    path: "/api/approvals/:approvalID/approve",
    body: Approval.DecideInput,
    response: Approval.Item,
  },
  reject: {
    method: "POST",
    path: "/api/approvals/:approvalID/reject",
    body: Approval.DecideInput,
    response: Approval.Item,
  },
} as const
