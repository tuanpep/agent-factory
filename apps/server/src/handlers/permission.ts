import { Api } from "@xone/contracts/api"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { responderOf } from "./wait"

/**
 * Approvals belong to the user who started the run, and saved approvals to the user who saved them: only that user
 * or an admin may see, answer or forget them. Anyone else is told they do not exist. Runs and rules stored before
 * users were recorded are admin-only.
 */
export function permissionHandlers(app: Builder.Info) {
  const store = app.engine.store
  return new Hono()
    .get(Api.routes.permission.list.path, async (c) => {
      const waits = await app.engine.pendingWaits(responderOf(Middleware.actorOf(c)))
      return Http.json(waits.filter((wait) => wait.kind === "approval").map((wait) => wait.request))
    })
    .get(Api.routes.permission.rules.path, async (c) => {
      const actor = Middleware.actorOf(c)
      return Http.json((await store.savedRules()).filter((rule) => Access.canManage(rule.userID ?? null, actor)))
    })
    .delete(Api.routes.permission.forget.path, async (c) => {
      const ruleID = c.req.param("ruleID")
      const rule = (await store.savedRules()).find((candidate) => candidate.id === ruleID)
      if (!rule || !Access.canManage(rule.userID ?? null, Middleware.actorOf(c)) || !(await store.deleteRule(ruleID)))
        return Http.error("not_found", "No saved approval with that ID")
      return Http.empty()
    })
    .post(Api.routes.permission.reply.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.permission.reply.body)
      if ("response" in input) return input.response
      const requestID = c.req.param("requestID")
      const responder = responderOf(Middleware.actorOf(c))
      const wait = await app.engine.getWait(requestID, responder)
      const { reply, message, remember, edit } = input.data
      const answered =
        wait?.kind === "approval" && wait.status === "pending"
          ? await app.engine.answer(
              requestID,
              {
                action: reply,
                data: {
                  ...(message === undefined ? {} : { message }),
                  ...(remember === undefined ? {} : { remember }),
                  ...(edit === undefined ? {} : { edit }),
                },
              },
              responder,
            )
          : undefined
      if (answered?.kind === "invalid") return Http.error("bad_request", answered.error)
      return answered?.kind === "accepted"
        ? Http.empty()
        : Http.error("not_found", "No pending permission request with that ID")
    })
}
