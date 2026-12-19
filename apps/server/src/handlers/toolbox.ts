import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { ToolboxSemver } from "@xone/builder/toolbox-semver"
import { Api } from "@xone/contracts/api"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function toolboxHandlers(app: Builder.Info, identity: IdentityStore.Store) {
  const toolboxes = app.toolboxes
  const names = async () => new Map((await identity.listUsers()).map((account) => [account.id, account.name]))

  async function savedResult(saved: Builder.SavedToolbox, status = 200) {
    if ("errors" in saved) return invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
    return Http.json(named(saved.detail, await names()), status)
  }

  async function savedReview(saved: Builder.SavedReview) {
    if ("errors" in saved) return invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
    return Http.json(saved.review)
  }

  function savedVersion(saved: Builder.SavedVersion) {
    return "errors" in saved ? invalid(saved.errors) : Http.json(saved.version)
  }

  return new Hono()
    .get(Api.routes.toolbox.list.path, async () => {
      const lookup = await names()
      return Http.json(toolboxes.list().map((summary) => named(summary, lookup)))
    })
    .post(Api.routes.toolbox.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.create.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.create(input.data, Middleware.actorOf(c))
      return savedResult(saved, 201)
    })
    .get(Api.routes.toolbox.get.path, async (c) => {
      const found = toolboxes.get(c.req.param("toolboxID"))
      return found ? Http.json(named(found, await names())) : missing()
    })
    .put(Api.routes.toolbox.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.update.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.update(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return savedResult(saved)
    })
    .delete(Api.routes.toolbox.remove.path, async (c) => {
      const removed = await toolboxes.remove(c.req.param("toolboxID"), Middleware.actorOf(c))
      if (removed === false) return missing()
      return removed === true ? Http.empty() : invalid(removed.errors)
    })
    .post(Api.routes.toolbox.validate.path, (c) => {
      const result = toolboxes.validate(c.req.param("toolboxID"))
      return result ? Http.json(result) : missing()
    })
    .post(Api.routes.toolbox.test.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.test.body)
      if ("response" in input) return input.response
      const result = await toolboxes.test(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      if (!result) return missing()
      return "errors" in result ? invalid(result.errors) : Http.json(result)
    })
    .post(Api.routes.toolbox.publish.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.publish.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.publish(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return savedResult(saved)
    })
    .get(Api.routes.toolbox.versions.path, (c) => {
      const versions = toolboxes.versions(c.req.param("toolboxID"))
      return versions ? Http.json(versions) : missing()
    })
    .get(Api.routes.toolbox.version.path, (c) => {
      const version = parseVersion(c.req.param("version"))
      if (version === undefined) return invalidVersion()
      const found = toolboxes.version(c.req.param("toolboxID"), version)
      return found ? Http.json(found) : missing()
    })
    .get(Api.routes.toolbox.diff.path, (c) => {
      const from = parseVersion(c.req.param("from"))
      if (from === undefined) return invalidVersion()
      const to = parseVersion(c.req.param("to"))
      if (to === undefined) return invalidVersion()
      const before = toolboxes.version(c.req.param("toolboxID"), from)
      const after = toolboxes.version(c.req.param("toolboxID"), to)
      if (!before || !after) return missing()
      return Http.json(
        ToolboxSemver.diff({ spec: before.spec, tools: before.tools }, { spec: after.spec, tools: after.tools }),
      )
    })
    .post(Api.routes.toolbox.deprecate.path, async (c) => {
      const version = parseVersion(c.req.param("version"))
      if (version === undefined) return invalidVersion()
      const saved = await toolboxes.deprecate(c.req.param("toolboxID"), version, Middleware.actorOf(c))
      return saved ? savedVersion(saved) : missing()
    })
    .post(Api.routes.toolbox.yank.path, async (c) => {
      const version = parseVersion(c.req.param("version"))
      if (version === undefined) return invalidVersion()
      const saved = await toolboxes.yank(c.req.param("toolboxID"), version, Middleware.actorOf(c))
      return saved ? savedVersion(saved) : missing()
    })
    .post(Api.routes.toolbox.undeprecate.path, async (c) => {
      const version = parseVersion(c.req.param("version"))
      if (version === undefined) return invalidVersion()
      const saved = await toolboxes.undeprecate(c.req.param("toolboxID"), version, Middleware.actorOf(c))
      return saved ? savedVersion(saved) : missing()
    })
    .post(Api.routes.toolbox.rollback.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.rollback.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.rollback(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return savedResult(saved)
    })
    .post(Api.routes.toolbox.import.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.import.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.import(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      if ("errors" in saved) return invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
      return Http.json({ ...saved.result, detail: named(saved.result.detail, await names()) })
    })
    .post(Api.routes.toolbox.submit.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.submit.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.submit(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      return saved ? savedReview(saved) : missing()
    })
    .get(Api.routes.toolbox.reviews.path, (c) => {
      const records = toolboxes.reviews(c.req.param("toolboxID"))
      return records ? Http.json(records) : missing()
    })
    .post(Api.routes.toolbox.approve.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.approve.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.approve(
        c.req.param("toolboxID"),
        c.req.param("reviewID"),
        input.data,
        Middleware.actorOf(c),
      )
      if (!saved) return missing()
      return savedResult(saved)
    })
    .post(Api.routes.toolbox.reject.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.reject.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.reject(
        c.req.param("toolboxID"),
        c.req.param("reviewID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedReview(saved) : missing()
    })
    .get(Api.routes.review.queue.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.review.queue.query)
      if ("response" in query) return query.response
      return Http.json(await toolboxes.reviewQueue(query.data, Middleware.actorOf(c)))
    })
    .get(Api.routes.catalog.tools.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.catalog.tools.query)
      if ("response" in query) return query.response
      return Http.json(app.catalogTools(query.data))
    })
    .get(Api.routes.catalog.categories.path, () => Http.json(app.catalogCategories()))
}

function named<T extends { ownerID: string | null }>(item: T, names: Map<string, string>) {
  return { ...item, ownerName: item.ownerID === null ? null : (names.get(item.ownerID) ?? null) }
}

function missing() {
  return Http.error("not_found", "No toolbox with that ID")
}

function parseVersion(raw: string) {
  const version = Number(raw)
  return Number.isInteger(version) && version >= 1 ? version : undefined
}

function invalidVersion() {
  return Http.error("bad_request", "Version must be a positive integer")
}

function invalid(errors: Toolbox.FieldError[]) {
  return Http.error("bad_request", errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
}
