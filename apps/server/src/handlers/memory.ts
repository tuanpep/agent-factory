import type { Builder } from "@xone/builder/builder"
import { MemoryStore } from "@xone/builder/memory-store"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** A change to an entry that moved on answers with the latest one, so the screen can show it instead. */
function stale(cause: unknown, latest: unknown) {
  if (cause instanceof MemoryStore.Refused && cause.reason === "stale")
    return Http.conflict([{ path: ["expectedRevision"], message: cause.message }], latest)
  throw cause
}

export function memoryHandlers(app: Builder.Info) {
  const missingAgent = () => Http.error("not_found", "No agent with that ID")
  const missingMemory = () => Http.error("not_found", "No memory with that ID")
  return new Hono()
    .get(Api.routes.agentMemory.list.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      return Http.json(await app.memory.listShared(agentID, Middleware.actorOf(c)))
    })
    .get(Api.routes.agentMemory.stats.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      return Http.json(await app.memory.statsShared(agentID, Middleware.actorOf(c)))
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
      const memoryID = c.req.param("memoryID")
      const actor = Middleware.actorOf(c)
      return app.memory.updateShared(agentID, memoryID, input.data, actor).then(
        (updated) => (updated ? Http.json(updated) : Http.error("not_found", "No shared memory with that ID")),
        async (cause: unknown) =>
          stale(
            cause,
            (await app.memory.listShared(agentID, actor)).find((entry) => entry.id === memoryID),
          ),
      )
    })
    .delete(Api.routes.agentMemory.remove.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const removed = await app.memory.removeShared(agentID, c.req.param("memoryID"), Middleware.actorOf(c))
      return removed ? Http.empty() : Http.error("not_found", "No shared memory with that ID")
    })
    .get(Api.routes.memory.export.path, async (c) =>
      Http.json(await app.memory.exportOwned(Middleware.actorOf(c).id), 200, {
        "Content-Disposition": 'attachment; filename="memory-export.json"',
      }),
    )
    .get(Api.routes.memory.preferences.path, async (c) =>
      Http.json(await app.memory.preferences(Middleware.actorOf(c).id)),
    )
    .patch(Api.routes.memory.preferences.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.memory.updatePreferences.body)
      if ("response" in input) return input.response
      return Http.json(await app.memory.updatePreferences(Middleware.actorOf(c).id, input.data))
    })
    .delete(Api.routes.memory.purge.path, async (c) => {
      await app.memory.purgeAllOwned(Middleware.actorOf(c).id)
      return Http.empty()
    })
    .get(Api.routes.memory.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.memory.list.query)
      if ("response" in query) return query.response
      return Http.json(await app.memory.listOwned(Middleware.actorOf(c).id, query.data))
    })
    .patch(Api.routes.memory.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.memory.update.body)
      if ("response" in input) return input.response
      const userID = Middleware.actorOf(c).id
      const memoryID = c.req.param("memoryID")
      return app.memory.updateOwned(userID, memoryID, input.data).then(
        (updated) => (updated ? Http.json(updated) : missingMemory()),
        async (cause: unknown) => stale(cause, (await app.memory.versionsOwned(userID, memoryID))?.at(-1)),
      )
    })
    .get(Api.routes.memory.versions.path, async (c) => {
      const versions = await app.memory.versionsOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return versions ? Http.json(versions) : missingMemory()
    })
    .post(Api.routes.memory.approve.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.memory.approve.query)
      if ("response" in query) return query.response
      const userID = Middleware.actorOf(c).id
      const memoryID = c.req.param("memoryID")
      return app.memory.approveOwned(userID, memoryID, query.data).then(
        (approved) => (approved ? Http.json(approved) : Http.error("not_found", "No pending memory with that ID")),
        async (cause: unknown) => stale(cause, (await app.memory.versionsOwned(userID, memoryID))?.at(-1)),
      )
    })
    .post(Api.routes.memory.discard.path, async (c) => {
      const removed = await app.memory.removeOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return removed ? Http.empty() : Http.error("not_found", "No memory with that ID")
    })
    .delete(Api.routes.memory.remove.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.memory.remove.query)
      if ("response" in query) return query.response
      const actor = Middleware.actorOf(c)
      const memoryID = c.req.param("memoryID")
      const removed =
        query.data.purge === "true"
          ? await app.memory.purgeOwned(actor.id, memoryID)
          : await app.memory.forgetOwned(actor.id, memoryID)
      return removed ? Http.empty() : missingMemory()
    })
}
