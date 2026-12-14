import { Api } from "@xone/contracts/api"
import type { Assistant } from "@xone/expense/assistant"

import { Http } from "../http"

export function permissionHandlers(assistant: Assistant.Assistant) {
  const permission = assistant.engine.permission
  const store = assistant.engine.store
  return {
    [Api.routes.permission.list.path]: {
      GET: () => Http.json(permission.list()),
    },
    [Api.routes.permission.rules.path]: {
      GET: () => Http.json(store.savedRules()),
    },
    [Api.routes.permission.forget.path]: {
      DELETE: (req: Request & { params: { ruleID: string } }) =>
        store.deleteRule(req.params.ruleID) ? Http.empty() : Http.error("not_found", "No saved approval with that ID"),
    },
    [Api.routes.permission.reply.path]: {
      POST: async (req: Request & { params: { requestID: string } }) => {
        const input = await Http.body(req, Api.routes.permission.reply.body)
        if ("response" in input) return input.response
        if (!permission.reply(req.params.requestID, input.data.reply, input.data.message, input.data.remember)) {
          return Http.error("not_found", "No pending permission request with that ID")
        }
        return Http.empty()
      },
    },
  }
}
