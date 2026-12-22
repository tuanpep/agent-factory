import { Api } from "@xone/contracts/api"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function agentHandlers(app: Builder.Info) {
  return (
    new Hono()
      .get(Api.routes.agent.list.path, () => Http.json(app.engine.summaries()))
      .post(Api.routes.agent.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.create.body)
        if ("response" in input) return input.response
        return respond(await app.agents.create(input.data, Middleware.actorOf(c)), 201)
      })
      .get(Api.routes.agent.get.path, (c) => {
        const found = app.agents.get(c.req.param("agentID"))
        return found ? Http.json(found) : missing()
      })
      .put(Api.routes.agent.update.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.update.body)
        if ("response" in input) return input.response
        const saved = await app.agents.update(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? respond(saved) : missing()
      })
      .get(Api.routes.agent.draft.path, async (c) => {
        const draft = await app.agents.draft(c.req.param("agentID"))
        return draft ? Http.json(draft) : missing()
      })
      .put(Api.routes.agent.saveDraft.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.saveDraft.body)
        if ("response" in input) return input.response
        const saved = await app.agents.saveDraft(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? draftResult(saved) : missing()
      })
      .post(Api.routes.agent.publish.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.publish.body)
        if ("response" in input) return input.response
        const saved = await app.agents.publish(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? versionResult(saved) : missing()
      })
      .put(Api.routes.agent.promote.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.promote.body)
        if ("response" in input) return input.response
        const saved = await app.agents.promote(
          c.req.param("agentID"),
          c.req.param("label"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? promotedResult(saved) : missing()
      })
      .get(Api.routes.agent.versions.path, async (c) => {
        const versions = await app.agents.versions(c.req.param("agentID"))
        return versions ? Http.json(versions) : missing()
      })
      .get(Api.routes.agent.version.path, async (c) => {
        const version = Number(c.req.param("version"))
        if (!Number.isInteger(version) || version < 1)
          return Http.error("bad_request", "Version must be a positive integer")
        const found = await app.agents.version(c.req.param("agentID"), version)
        return found ? Http.json(found) : missing()
      })
      .get(Api.routes.agent.diff.path, async (c) => {
        const from = Number(c.req.param("from"))
        const to = Number(c.req.param("to"))
        if (!Number.isInteger(from) || from < 1 || !Number.isInteger(to) || to < 1)
          return Http.error("bad_request", "Versions must be positive integers")
        const diff = await app.agents.diff(c.req.param("agentID"), from, to)
        return diff ? Http.json(diff) : missing()
      })
      .delete(Api.routes.agent.remove.path, async (c) => {
        const removed = await app.agents.remove(c.req.param("agentID"), Middleware.actorOf(c))
        if (removed === false) return missing()
        return removed === true ? Http.empty() : Http.invalid(removed.errors)
      })
      .get(Api.routes.agent.specs.path, () => Http.json(app.agents.list()))
      // Saved agent test cases and runs (registry v2 phase 4). `tests/run` is registered before `:testID`.
      .get(Api.routes.agentTest.list.path, async (c) => {
        const cases = await app.agentTests.list(c.req.param("agentID"))
        return cases ? Http.json(cases) : missing()
      })
      .post(Api.routes.agentTest.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.create.body)
        if ("response" in input) return input.response
        const saved = await app.agentTests.create(c.req.param("agentID"), input.data)
        if (!saved) return missing()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, 201)
      })
      .post(Api.routes.agentTest.run.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.run.body)
        if ("response" in input) return input.response
        // Builder awaits the candidate run; the response is a finished (or error) record clients can also poll by id.
        const run = await app.agentTests.run(c.req.param("agentID"), input.data)
        if (!run) return missingTest()
        return "errors" in run ? Http.invalid(run.errors) : Http.json(run, 201)
      })
      .get(Api.routes.agentTest.runs.path, async (c) => {
        const runs = await app.agentTests.runs(c.req.param("agentID"), c.req.param("testID"))
        return runs ? Http.json(runs) : missingTest()
      })
      .get(Api.routes.agentTest.get.path, async (c) => {
        const found = await app.agentTests.get(c.req.param("agentID"), c.req.param("testID"))
        return found ? Http.json(found) : missingTest()
      })
      .put(Api.routes.agentTest.update.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.update.body)
        if ("response" in input) return input.response
        const saved = await app.agentTests.update(c.req.param("agentID"), c.req.param("testID"), input.data)
        if (!saved) return missingTest()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
      })
      .delete(Api.routes.agentTest.remove.path, async (c) => {
        const removed = await app.agentTests.remove(c.req.param("agentID"), c.req.param("testID"))
        return removed ? Http.empty() : missingTest()
      })
      .get(Api.routes.agentTest.getRun.path, async (c) => {
        const found = await app.agentTests.getRun(c.req.param("agentID"), c.req.param("runID"))
        return found ? Http.json(found) : Http.error("not_found", "No test run with that ID")
      })
      .get(Api.routes.agent.export.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.export.query)
        if ("response" in query) return query.response
        const exported = await app.agents.export(c.req.param("agentID"), query.data)
        if (!exported) return missing()
        if ("errors" in exported) return Http.invalid(exported.errors)
        return new Response(exported.content.slice().buffer, {
          headers: {
            "Content-Type": exported.contentType,
            "Content-Disposition": /^[\x20-\x7e]+$/.test(exported.filename)
              ? `attachment; filename="${exported.filename}"`
              : `attachment; filename="agent.yaml"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`,
          },
        })
      })
      .post(Api.routes.agent.import.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.import.body)
        if ("response" in input) return input.response
        const manifest = input.data.manifest
        const existing =
          input.data.agentID !== undefined
            ? app.agents.get(input.data.agentID)
            : app.agents.list().find((entry) => entry.spec.name.toLowerCase() === manifest.name.toLowerCase())
        const saved = await app.agents.import(input.data, Middleware.actorOf(c))
        if (!saved) return missing()
        return respond(saved, existing ? 200 : 201)
      })
  )
}

function missing() {
  return Http.error("not_found", "No agent with that ID")
}

function missingTest() {
  return Http.error("not_found", "No test case with that ID")
}

function respond(saved: Builder.Saved, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.spec, status)
}

function draftResult(saved: Builder.SavedDraft) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.draft)
}

function versionResult(saved: Builder.PublishedAgent) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.version)
}

function promotedResult(saved: Builder.PromotedAgent) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
}
