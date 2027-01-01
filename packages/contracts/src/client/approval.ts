export * as ApprovalClient from "./approval"

import type { z } from "zod"

import { Api } from "../api"
import type { Approval } from "../approval"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    approval: {
      list: async (query: Approval.ListQuery = {}) =>
        read(
          await send(Api.routes.approval.list, { query: ClientTransport.defined(query) }),
          Api.routes.approval.list.response,
        ),
      get: async (approvalID: string) =>
        read(await send(Api.routes.approval.get, { params: { approvalID } }), Api.routes.approval.get.response),
      approve: async (approvalID: string, input: z.input<typeof Api.routes.approval.approve.body> = {}) =>
        read(
          await send(Api.routes.approval.approve, { params: { approvalID }, body: input }),
          Api.routes.approval.approve.response,
        ),
      reject: async (approvalID: string, input: z.input<typeof Api.routes.approval.reject.body> = {}) =>
        read(
          await send(Api.routes.approval.reject, { params: { approvalID }, body: input }),
          Api.routes.approval.reject.response,
        ),
    },
  }
}
