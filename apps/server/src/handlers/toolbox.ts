import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { ToolboxManifest } from "@xone/builder/toolbox-manifest"
import { ToolboxSemver } from "@xone/builder/toolbox-semver"
import { Api } from "@xone/contracts/api"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Hono } from "hono"

import type { AppsFrames } from "../apps-frames"
import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { connectionHandlers } from "./connection"

export function toolboxHandlers(app: Builder.Info, identity: IdentityStore.Store, appsFrames?: AppsFrames.Config) {
  const toolboxes = app.toolboxes
  const names = async () => new Map((await identity.listUsers()).map((account) => [account.id, account.name]))

  async function savedResult(saved: Builder.SavedToolbox, status = 200) {
    if ("errors" in saved) return Http.invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
    return Http.json(named(saved.detail, await names()), status)
  }

  async function savedReview(saved: Builder.SavedReview) {
    if ("errors" in saved) return Http.invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
    return Http.json(saved.review)
  }

  async function savedChange(saved: Builder.SavedChange, status = 200) {
    if ("errors" in saved) return Http.invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
    return Http.json(saved.change, status)
  }

  function savedVersion(saved: Builder.SavedVersion) {
    return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.version)
  }

  return new Hono()
    .route("/", connectionHandlers(app, identity))
    .put(Api.routes.toolbox.apps.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.apps.body)
      if ("response" in input) return input.response
      if (input.data.enabled && !appsFrames)
        return Http.invalid([
          { path: ["enabled"], message: "Set XONE_APPS_ORIGIN on the server before turning MCP apps on" },
        ])
      const saved = await toolboxes.setApps(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      return saved ? savedResult(saved) : missing()
    })
    .get(Api.routes.toolbox.appResource.path, async (c) => {
      const found = await toolboxes.appResource(c.req.param("toolboxID"), c.req.param("hash"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .get(Api.routes.toolbox.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.toolbox.list.query)
      if ("response" in query) return query.response
      const actor = Middleware.actorOf(c)
      const lookup = await names()
      const listed = toolboxes.list(actor)
      const allowed = new Set(
        app.workspaces.visible(
          "toolbox",
          listed.map((item) => item.id),
          actor,
          query.data.workspaceID,
        ),
      )
      return Http.json(listed.filter((item) => allowed.has(item.id)).map((summary) => named(summary, lookup)))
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
      return removed === true ? Http.empty() : Http.invalid(removed.errors)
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
      return "errors" in result ? Http.invalid(result.errors) : Http.json(result)
    })
    .post(Api.routes.toolbox.testSource.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.testSource.body)
      if ("response" in input) return input.response
      const result = await toolboxes.testSource(c.req.param("toolboxID"), input.data, Middleware.actorOf(c))
      if (!result) return missing()
      return "errors" in result ? Http.invalid(result.errors) : Http.json(result)
    })
    .post(Api.routes.toolbox.syncMcp.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.syncMcp.body)
      if ("response" in input) return input.response
      const id = c.req.param("toolboxID")
      const actor = Middleware.actorOf(c)
      const saved =
        input.data.sourceID === undefined
          ? await toolboxes.sync(id, input.data, actor)
          : await toolboxes.sync(id, input.data.sourceID, input.data, actor)
      if (!saved) return missing()
      if ("errors" in saved) return Http.invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
      return Http.json({ detail: named(saved.detail, await names()), diff: saved.diff })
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
      const version = parseVersion(c.req.param("version"))
      if (version === undefined) return invalidVersion()
      const found = toolboxes.version(c.req.param("toolboxID"), version, Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .get(Api.routes.toolbox.diff.path, (c) => {
      const from = parseVersion(c.req.param("from"))
      if (from === undefined) return invalidVersion()
      const to = parseVersion(c.req.param("to"))
      if (to === undefined) return invalidVersion()
      const actor = Middleware.actorOf(c)
      const before = toolboxes.version(c.req.param("toolboxID"), from, actor)
      const after = toolboxes.version(c.req.param("toolboxID"), to, actor)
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
      if ("errors" in saved) return Http.invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
      return Http.json({ ...saved.result, detail: named(saved.result.detail, await names()) })
    })
    .post(Api.routes.toolbox.sync.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.sync.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.syncSource(
        c.req.param("toolboxID"),
        c.req.param("sourceID"),
        input.data,
        Middleware.actorOf(c),
      )
      if (!saved) return missing()
      if ("errors" in saved) return Http.invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
      return Http.json({ ...saved.result, detail: named(saved.result.detail, await names()) })
    })
    .post(Api.routes.toolbox.importManifest.path, async (c) => {
      const parsed = await manifestBody(c.req.raw)
      if ("response" in parsed) return parsed.response
      const target = importTarget(parsed.value)
      if (target !== undefined && app.workspaces.hides("toolbox", target, Middleware.actorOf(c))) return missing()
      const saved = await ToolboxManifest.importDraft(toolboxes, parsed.value, Middleware.actorOf(c))
      if (!saved) return missing()
      if ("errors" in saved) return Http.invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
      return Http.json(named(saved.detail, await names()), importTarget(parsed.value) === undefined ? 201 : 200)
    })
    .get(Api.routes.toolbox.export.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.toolbox.export.query)
      if ("response" in query) return query.response
      const id = c.req.param("toolboxID")
      if (!toolboxes.get(id, Middleware.actorOf(c))) return missing()
      if (query.data.version !== undefined) {
        const version = Number(query.data.version)
        if (!Number.isInteger(version) || version < 1)
          return Http.error("bad_request", "Version must be a positive integer")
      }
      const manifest = ToolboxManifest.exportManifest(toolboxes, id, query.data)
      if (!manifest) return Http.error("not_found", "No exported version with that number")
      return manifestResponse(c.req.raw, manifest)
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
      return Array.isArray(result) ? Http.json(result) : Http.invalid(result.errors)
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
      const actor = Middleware.actorOf(c)
      const { workspaceID, ...filters } = query.data
      const listed = await toolboxes.reviewQueue(filters, actor)
      return Http.json(app.workspaces.scoped("toolbox", listed, (review) => review.toolboxID, actor, workspaceID))
    })
    .get(Api.routes.catalog.tools.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.catalog.tools.query)
      if ("response" in query) return query.response
      return Http.json(app.catalogTools(query.data, Middleware.actorOf(c)))
    })
    .get(Api.routes.catalog.categories.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.catalog.categories.query)
      if ("response" in query) return query.response
      return Http.json(app.catalogCategories(Middleware.actorOf(c), query.data.workspaceID))
    })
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

function parseVersion(raw: string) {
  const version = Number(raw)
  return Number.isInteger(version) && version >= 1 ? version : undefined
}

function invalidVersion() {
  return Http.error("bad_request", "Version must be a positive integer")
}

const YAML_TYPES = new Set(["application/yaml", "application/x-yaml", "text/yaml", "text/x-yaml"])

async function manifestBody(req: Request): Promise<{ value: unknown } | { response: Response }> {
  const media = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? ""
  const json = media === "application/json" || media.endsWith("+json")
  if (!json && !YAML_TYPES.has(media))
    return { response: Http.error("bad_request", "Send the body as application/json or application/yaml") }
  const text = await req.text()
  const parsed = json ? parseJson(text) : parseYaml(text)
  if (!parsed.ok) return { response: Http.error("bad_request", json ? "Send valid JSON" : "Send valid YAML") }
  return { value: importShape(parsed.value) }
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

function parseYaml(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: Bun.YAML.parse(text) }
  } catch {
    return { ok: false }
  }
}

/** Accept a bare manifest file as well as the import input wrapper with an optional target toolbox. */
function importShape(value: unknown): unknown {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    if (!("apiVersion" in record) && "manifest" in record) return record
  }
  return { manifest: value }
}

function importTarget(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  return "manifest" in record && typeof record.toolboxID === "string" ? record.toolboxID : undefined
}

function requestedFormat(req: Request): "json" | "yaml" {
  const explicit = new URL(req.url).searchParams.get("format")?.toLowerCase()
  if (explicit === "yaml" || explicit === "yml") return "yaml"
  if (explicit === "json") return "json"
  const accept = req.headers.get("accept")
  if (!accept) return "json"
  const ranked = accept
    .split(",")
    .map((part, index) => {
      const [type = "", ...params] = part.split(";").map((piece) => piece.trim())
      const quality = params.find((param) => param.toLowerCase().startsWith("q="))
      const q = quality === undefined ? 1 : Number(quality.slice(2))
      return { type: type.toLowerCase(), q: Number.isFinite(q) ? q : 0, index }
    })
    .filter((entry) => entry.q > 0)
    .toSorted((a, b) => b.q - a.q || a.index - b.index)
  for (const entry of ranked) {
    if (YAML_TYPES.has(entry.type)) return "yaml"
    if (entry.type === "application/json" || entry.type.endsWith("+json") || entry.type === "*/*") return "json"
  }
  return "json"
}

function manifestResponse(req: Request, manifest: NonNullable<ReturnType<typeof ToolboxManifest.exportManifest>>) {
  const format = requestedFormat(req)
  const body = format === "yaml" ? Bun.YAML.stringify(manifest, null, 2) : JSON.stringify(manifest)
  return new Response(body, {
    headers: {
      "Content-Type": format === "yaml" ? "application/yaml" : "application/json",
      "Content-Disposition": `attachment; filename="${manifest.name}.${format}"`,
      "Cache-Control": "no-store",
    },
  })
}
