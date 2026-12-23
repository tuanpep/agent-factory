import { Api } from "@xone/contracts/api"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import type { Auth } from "@xone/contracts/auth"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/**
 * Approvals belong to the user who started the run, and saved approvals to the user who saved them: only that user
 * or an admin may see, answer or forget them. Anyone else is told they do not exist. Runs and rules stored before
 * users were recorded are admin-only.
 */
export function permissionHandlers(app: Builder.Info) {
  const permission = app.engine.permission
  const store = app.engine.store
  const mayAct = async (runID: string, actor: Auth.Actor) =>
    Access.canManage((await store.get(runID))?.userID ?? null, actor)
  return new Hono()
    .get(Api.routes.permission.list.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const requests = permission.list()
      const allowed = await Promise.all(requests.map((request) => mayAct(request.runID, actor)))
      return Http.json(requests.filter((_, index) => allowed[index]))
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
      const request = permission.list().find((candidate) => candidate.id === requestID)
      const actor = Middleware.actorOf(c)
      const answered =
        request !== undefined &&
        (await mayAct(request.runID, actor)) &&
        permission.reply(
          requestID,
          input.data.reply,
          input.data.message,
          input.data.remember,
          input.data.edit,
          actor.id,
        )
      return answered ? Http.empty() : Http.error("not_found", "No pending permission request with that ID")
    })
}
