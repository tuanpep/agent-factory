import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function memoryHandlers(app: Builder.Info) {
  const missingAgent = () => Http.error("not_found", "No agent with that ID")
  return new Hono()
    .get(Api.routes.agentMemory.list.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      return Http.json(await app.memory.listShared(agentID, Middleware.actorOf(c)))
    })
    .post(Api.routes.agentMemory.create.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const input = await Http.body(c.req.raw, Api.routes.agentMemory.create.body)
      if ("response" in input) return input.response
      const created = await app.memory.createShared(agentID, input.data, Middleware.actorOf(c))
      return created ? Http.json(created, 201) : Http.error("not_found", "No personal memory with that ID")
    })
    .patch(Api.routes.agentMemory.update.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const input = await Http.body(c.req.raw, Api.routes.agentMemory.update.body)
      if ("response" in input) return input.response
      const updated = await app.memory.updateShared(agentID, c.req.param("memoryID"), input.data, Middleware.actorOf(c))
      return updated ? Http.json(updated) : Http.error("not_found", "No shared memory with that ID")
    })
    .delete(Api.routes.agentMemory.remove.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const removed = await app.memory.removeShared(agentID, c.req.param("memoryID"), Middleware.actorOf(c))
      return removed ? Http.empty() : Http.error("not_found", "No shared memory with that ID")
    })
    .get(Api.routes.memory.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.memory.list.query)
      if ("response" in query) return query.response
      return Http.json(await app.memory.listOwned(Middleware.actorOf(c).id, query.data))
    })
    .post(Api.routes.memory.approve.path, async (c) => {
      const approved = await app.memory.approveOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return approved ? Http.json(approved) : Http.error("not_found", "No pending memory with that ID")
    })
    .post(Api.routes.memory.discard.path, async (c) => {
      const removed = await app.memory.removeOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return removed ? Http.empty() : Http.error("not_found", "No memory with that ID")
    })
    .delete(Api.routes.memory.remove.path, async (c) => {
      const removed = await app.memory.removeOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return removed ? Http.empty() : Http.error("not_found", "No memory with that ID")
    })
}
