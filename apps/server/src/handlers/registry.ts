import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Registry } from "@xone/contracts/registry"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function registryHandlers(app: Builder.Info, identity?: IdentityStore.Store) {
  const registry = app.registry
  const names = async () =>
    identity
      ? new Map((await identity.listUsers()).map((account) => [account.id, account.name]))
      : new Map<string, string>()
  return new Hono()
    .get(Api.routes.registry.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.registry.list.query)
      if ("response" in query) return query.response
      const lookup = await names()
      return Http.json(
        registry.list(query.data).map((summary) => ({
          ...summary,
          ...(summary.maintainers === undefined
            ? {}
            : {
                maintainers: summary.maintainers.map((entry) => ({
                  ...entry,
                  name: lookup.get(entry.id) ?? entry.name,
                })),
              }),
        })),
      )
    })
    .post(Api.routes.registry.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.create.body)
      if ("response" in input) return input.response
      return savedItem(await registry.create(input.data, Middleware.actorOf(c)), await names(), 201)
    })
    .get(Api.routes.registry.get.path, async (c) => {
      const item = registry.get(c.req.param("itemID"))
      return item ? Http.json(namedItem(item, await names())) : missing()
    })
    .put(Api.routes.registry.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.update.body)
      if ("response" in input) return input.response
      const saved = await registry.update(c.req.param("itemID"), input.data, Middleware.actorOf(c))
      return saved ? savedItem(saved, await names()) : missing()
    })
    .get(Api.routes.registry.versions.path, async (c) => {
      const versions = await registry.versions(c.req.param("itemID"))
      return versions ? Http.json(versions) : missing()
    })
    .get(Api.routes.registry.version.path, async (c) => {
      const version = Number(c.req.param("version"))
      if (!Number.isInteger(version) || version < 1)
        return Http.error("bad_request", "Version must be a positive integer")
      const found = await registry.version(c.req.param("itemID"), version)
      return found ? Http.json(found) : missing()
    })
    .post(Api.routes.registry.publish.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.publish.body)
      if ("response" in input) return input.response
      const saved = await registry.publish(c.req.param("itemID"), input.data, Middleware.actorOf(c))
      return saved ? savedVersion(saved) : missing()
    })
    .put(Api.routes.registry.promote.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.promote.body)
      if ("response" in input) return input.response
      const saved = await registry.promote(
        c.req.param("itemID"),
        c.req.param("label"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedItem(saved, await names()) : missing()
    })
    .post(Api.routes.registry.deprecate.path, async (c) => {
      const version = Number(c.req.param("version"))
      if (!Number.isInteger(version) || version < 1)
        return Http.error("bad_request", "Version must be a positive integer")
      const input = await Http.body(c.req.raw, Api.routes.registry.deprecate.body)
      if ("response" in input) return input.response
      const saved = await registry.deprecate(c.req.param("itemID"), version, input.data, Middleware.actorOf(c))
      return saved ? savedVersion(saved) : missing()
    })
    .get(Api.routes.registry.releases.path, async (c) => {
      const releases = await registry.releases(c.req.param("itemID"))
      return releases ? Http.json(releases) : missing()
    })
    .get(Api.routes.registry.diff.path, async (c) => {
      const from = Number(c.req.param("from"))
      const to = Number(c.req.param("to"))
      if (!Number.isInteger(from) || from < 1 || !Number.isInteger(to) || to < 1)
        return Http.error("bad_request", "Versions must be positive integers")
      const diff = await registry.diff(c.req.param("itemID"), from, to)
      return diff ? Http.json(diff) : missing()
    })
    .post(Api.routes.registry.checks.path, (c) => {
      const checks = registry.checks(c.req.param("itemID"))
      return checks ? Http.json(checks) : missing()
    })
    .get(Api.routes.registry.getLabelGate.path, async (c) => {
      const gate = await registry.getLabelGate(c.req.param("itemID"), c.req.param("label"))
      return gate ? Http.json(gate) : missing()
    })
    .put(Api.routes.registry.labelGate.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.labelGate.body)
      if ("response" in input) return input.response
      const saved = await registry.labelGate(
        c.req.param("itemID"),
        c.req.param("label"),
        input.data,
        Middleware.actorOf(c),
      )
      if (!saved) return missing()
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
    })
    .delete(Api.routes.registry.remove.path, async (c) => {
      const removed = await registry.remove(c.req.param("itemID"), Middleware.actorOf(c))
      if (removed === false) return missing()
      return removed === true ? Http.empty() : Http.invalid(removed.errors)
    })
    .get(Api.routes.registry.usage.path, (c) => {
      const usage = registry.usage(c.req.param("itemID"))
      return usage ? Http.json(usage) : missing()
    })
    .post(Api.routes.registry.test.path, async (c) => {
      const result = await registry.test(c.req.param("itemID"))
      if (!result) return Http.error("not_found", "No MCP server with that ID")
      return "error" in result ? Http.error("upstream", result.error) : Http.json(result)
    })
    .post(Api.routes.registry.testGuardrail.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.testGuardrail.body)
      if ("response" in input) return input.response
      const result = await registry.testGuardrail(c.req.param("itemID"), input.data)
      return result ? Http.json(result) : Http.error("not_found", "No guardrail with that ID")
    })
    .get(Api.routes.registry.reviews.path, (c) => {
      const records = app.mcpReviews.list(c.req.param("itemID"))
      return records ? Http.json(records) : Http.error("not_found", "No MCP server with that ID")
    })
    .post(Api.routes.registry.acceptReview.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.acceptReview.body)
      if ("response" in input) return input.response
      const result = await app.mcpReviews.accept(c.req.param("itemID"), c.req.param("toolName"), input.data)
      if (!result) return Http.error("not_found", "No MCP server with that ID")
      return "errors" in result ? Http.invalid(result.errors) : Http.json(result.record)
    })
    .get(Api.routes.registry.categories.path, () => Http.json(registry.categories()))
    .post(Api.routes.registry.upload.path, async (c) => {
      // Required: a page on another site cannot send a custom header without a preflight, which this server refuses.
      const header = c.req.header(Api.FILE_NAME_HEADER)
      const decoded = header === undefined ? undefined : safeDecode(header)
      const name = decoded?.split(/[\\/]/).at(-1)?.trim()
      if (!name)
        return Http.error("bad_request", `Give the file name, URI-encoded, in the ${Api.FILE_NAME_HEADER} header`)
      const contentType = c.req.header("content-type") ?? "application/octet-stream"
      if (contentType.startsWith("multipart/form-data"))
        return Http.error("bad_request", "Send the file itself as the body, not a form")
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      if (!bytes.byteLength) return Http.error("bad_request", "The file is empty")
      const saved = await registry.upload(
        c.req.param("itemID"),
        { name, contentType, bytes },
        Middleware.actorOf(c),
      )
      if (!saved) return Http.error("not_found", "No skill with that ID")
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.file, 201)
    })
    .get(Api.routes.registry.download.path, async (c) => {
      const found = await registry.download(c.req.param("itemID"), c.req.param("fileID"))
      if (!found) return Http.error("not_found", "No file with that ID")
      return new Response(found.blob, {
        headers: {
          "Content-Type": found.file.contentType,
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(found.file.name)}`,
        },
      })
    })
    .get(Api.routes.registry.fileText.path, async (c) => {
      const text = await registry.fileText(c.req.param("itemID"), c.req.param("fileID"))
      return text === undefined ? Http.error("not_found", "No file with that ID") : Http.json({ text })
    })
    .delete(Api.routes.registry.removeFile.path, async (c) => {
      const removed = await registry.removeFile(
        c.req.param("itemID"),
        c.req.param("fileID"),
        Middleware.actorOf(c),
      )
      if (typeof removed === "object") return Http.conflict(removed.conflict.fields, removed.conflict.current)
      return removed ? Http.empty() : Http.error("not_found", "No file with that ID")
    })
    .get(Api.routes.registry.export.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.registry.export.query)
      if ("response" in query) return query.response
      const exported = await registry.export(c.req.param("itemID"), query.data)
      if (!exported) return missing()
      if ("errors" in exported) return Http.invalid(exported.errors)
      return new Response(exported.content.slice().buffer, {
        headers: {
          "Content-Type": exported.contentType,
          "Content-Disposition": `attachment; filename="${exported.filename}"`,
        },
      })
    })
    .post(Api.routes.registry.import.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.import.body)
      if ("response" in input) return input.response
      const { kind, manifest, itemID } = input.data
      const existing =
        itemID !== undefined
          ? registry.get(itemID)
          : registry.list({ kind }).find((item) => item.name.toLowerCase() === manifest.name.toLowerCase())
      const saved = await registry.import(input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return savedItem(saved, await names(), existing ? 200 : 201)
    })
    .put(Api.routes.registry.maintainers.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.maintainers.body)
      if ("response" in input) return input.response
      const saved = await registry.maintainers(c.req.param("itemID"), input.data, Middleware.actorOf(c))
      return saved ? savedItem(saved, await names()) : missing()
    })
    .get(Api.routes.registry.changes.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.registry.changes.query)
      if ("response" in query) return query.response
      const changes = registry.changes(c.req.param("itemID"), query.data, Middleware.actorOf(c))
      return changes ? Http.json(changes) : missing()
    })
    .post(Api.routes.registry.openChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.openChange.body)
      if ("response" in input) return input.response
      const saved = await registry.openChange(c.req.param("itemID"), input.data, Middleware.actorOf(c))
      return saved ? savedChange(saved, 201) : missing()
    })
    .get(Api.routes.registry.change.path, (c) => {
      const change = registry.change(c.req.param("itemID"), c.req.param("changeID"), Middleware.actorOf(c))
      return change ? Http.json(change) : missingChange()
    })
    .put(Api.routes.registry.updateChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.updateChange.body)
      if ("response" in input) return input.response
      const saved = await registry.updateChange(
        c.req.param("itemID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.registry.submitChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.submitChange.body)
      if ("response" in input) return input.response
      const saved = await registry.submitChange(
        c.req.param("itemID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.registry.approveChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.approveChange.body)
      if ("response" in input) return input.response
      const saved = await registry.approveChange(
        c.req.param("itemID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.registry.rejectChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.rejectChange.body)
      if ("response" in input) return input.response
      const saved = await registry.rejectChange(
        c.req.param("itemID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .post(Api.routes.registry.rebaseChange.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.registry.rebaseChange.body)
      if ("response" in input) return input.response
      const saved = await registry.rebaseChange(
        c.req.param("itemID"),
        c.req.param("changeID"),
        input.data,
        Middleware.actorOf(c),
      )
      return saved ? savedChange(saved) : missingChange()
    })
    .get(Api.routes.settings.ceiling.path, () => Http.json(app.ceiling.get()))
    .put(Api.routes.settings.setCeiling.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.settings.setCeiling.body)
      if ("response" in input) return input.response
      const saved = await app.ceiling.set(input.data, Middleware.actorOf(c))
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
    })
}

function savedItem(saved: Builder.SavedItem, lookup: Map<string, string> = new Map(), status = 200) {
  if ("conflict" in saved)
    return Http.conflict(
      saved.conflict.fields,
      saved.conflict.current ? namedItem(saved.conflict.current, lookup) : undefined,
    )
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(namedItem(saved.item, lookup), status)
}

function namedItem(item: Registry.Item, lookup: Map<string, string>): Registry.Item {
  return {
    ...item,
    ...(item.maintainers === undefined
      ? {}
      : { maintainers: item.maintainers.map((entry) => ({ ...entry, name: lookup.get(entry.id) ?? entry.name })) }),
  } as Registry.Item
}

function savedVersion(saved: Builder.SavedRegistryVersion, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.version, status)
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

function savedChange(saved: Builder.SavedRegistryChange, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.change, status)
}

function missing() {
  return Http.error("not_found", "No registry item with that ID")
}

function missingChange() {
  return Http.error("not_found", "No change request with that ID")
}
