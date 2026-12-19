import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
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

  async function savedChange(saved: Builder.SavedChange, status = 200) {
    if ("errors" in saved) return invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
    return Http.json(saved.change, status)
  }

  return new Hono()
    .get(Api.routes.toolbox.list.path, async (c) => {
      const lookup = await names()
      return Http.json(toolboxes.list(Middleware.actorOf(c)).map((summary) => named(summary, lookup)))
    })
    .post(Api.routes.toolbox.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.create.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.create(input.data, Middleware.actorOf(c))
      return savedResult(saved, 201)
    })
    .post(Api.routes.toolbox.fork.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.fork.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.fork(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      return saved ? savedResult(saved, 201) : missing()
    })
    .put(Api.routes.toolbox.maintainers.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.maintainers.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.maintainers(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      return saved ? savedResult(saved) : missing()
    })
    .get(Api.routes.toolbox.get.path, async (c) => {
      const found = toolboxes.get(c.req.param("toolboxID"), Middleware.actorOf(c))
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
      if (!toolboxes.get(c.req.param("toolboxID"), Middleware.actorOf(c))) return missing()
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
      const versions = toolboxes.versions(c.req.param("toolboxID"), Middleware.actorOf(c))
      return versions ? Http.json(versions) : missing()
    })
    .get(Api.routes.toolbox.version.path, (c) => {
      const version = Number(c.req.param("version"))
      if (!Number.isInteger(version) || version < 1)
        return Http.error("bad_request", "Version must be a positive integer")
      const found = toolboxes.version(c.req.param("toolboxID"), version, Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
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
      const records = toolboxes.reviews(c.req.param("toolboxID"), Middleware.actorOf(c))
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
    .get(Api.routes.toolbox.changes.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.toolbox.changes.query)
      if ("response" in query) return query.response
      const changes = toolboxes.changes(c.req.param("toolboxID"), query.data, Middleware.actorOf(c))
      return changes ? Http.json(changes) : missing()
    })
    .post(Api.routes.toolbox.openChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.openChange.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.openChange(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      return saved ? savedChange(saved, 201) : missing()
    })
    .get(Api.routes.toolbox.change.path, (c) => {
      const change = toolboxes.change(c.req.param("toolboxID"), c.req.param("changeID"), Middleware.actorOf(c))
      return change ? Http.json(change) : missingChange()
    })
    .put(Api.routes.toolbox.updateChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.updateChange.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.updateChange(
        c.req.param("toolboxID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.toolbox.runChecks.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.runChecks.body)
      if ("response" in input) return input.response
      const result = await toolboxes.runChecks(
        c.req.param("toolboxID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      if (!result) return missingChange()
      return Array.isArray(result) ? Http.json(result) : invalid(result.errors)
    })
    .post(Api.routes.toolbox.submitChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.submitChange.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.submitChange(
        c.req.param("toolboxID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.toolbox.approveChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.approveChange.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.approveChange(
        c.req.param("toolboxID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.toolbox.rejectChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.rejectChange.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.rejectChange(
        c.req.param("toolboxID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.toolbox.rebaseChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.rebaseChange.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.rebaseChange(
        c.req.param("toolboxID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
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

function named<T extends { ownerID: string | null; maintainers?: readonly Toolbox.Maintainer[] }>(
  item: T,
  names: Map<string, string>,
) {
  const maintainers = item.maintainers?.map((entry) => ({ ...entry, name: names.get(entry.id) ?? entry.name }))
  return {
    ...item,
    ownerName: item.ownerID === null ? null : (names.get(item.ownerID) ?? null),
    ...(maintainers === undefined ? {} : { maintainers }),
  }
}

function missing() {
  return Http.error("not_found", "No toolbox with that ID")
}

function missingChange() {
  return Http.error("not_found", "No change request with that ID")
}

function invalid(errors: Toolbox.FieldError[]) {
  return Http.error("bad_request", errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
}
