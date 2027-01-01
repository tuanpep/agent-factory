import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Knowledge } from "@xone/contracts/knowledge"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function knowledgeHandlers(app: Builder.Info) {
  const knowledge = app.knowledge
  return (
    new Hono()
      .get(Api.routes.knowledge.list.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.knowledge.list.query)
        if ("response" in query) return query.response
        const actor = Middleware.actorOf(c)
        const listed = await knowledge.list(actor)
        const allowed = new Set(
          app.workspaces.visible(
            "knowledge",
            listed.map((item) => item.id),
            actor,
            query.data.workspaceID,
          ),
        )
        return Http.json(listed.filter((item) => allowed.has(item.id)))
      })
      .post(Api.routes.knowledge.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.knowledge.create.body)
        if ("response" in input) return input.response
        return savedBase(await knowledge.create(input.data, Middleware.actorOf(c)), 201)
      })
      // Declared before `get`: `/api/knowledge/search` would otherwise be read as a base ID.
      .get(Api.routes.knowledge.search.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.knowledge.search.query)
        if ("response" in query) return query.response
        return Http.json(await knowledge.search(query.data, Middleware.actorOf(c)))
      })
      .get(Api.routes.knowledge.preview.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.knowledge.preview.query)
        if ("response" in query) return query.response
        return Http.json(await knowledge.preview(query.data, Middleware.actorOf(c)))
      })
      .get(Api.routes.knowledge.index.path, async (c) => {
        const status = await knowledge.index(c.req.param("knowledgeBaseID"), Middleware.actorOf(c))
        return status ? Http.json(status) : missingBase()
      })
      .get(Api.routes.knowledge.get.path, async (c) => {
        const base = await knowledge.get(c.req.param("knowledgeBaseID"), Middleware.actorOf(c))
        return base ? Http.json(base) : missingBase()
      })
      .put(Api.routes.knowledge.update.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.knowledge.update.body)
        if ("response" in input) return input.response
        const saved = await knowledge.update(c.req.param("knowledgeBaseID"), input.data, Middleware.actorOf(c))
        return saved ? savedBase(saved) : missingBase()
      })
      .delete(Api.routes.knowledge.remove.path, async (c) => {
        const removed = await knowledge.remove(c.req.param("knowledgeBaseID"), Middleware.actorOf(c))
        if (removed === false) return missingBase()
        return removed === true ? Http.empty() : Http.error("bad_request", errorsText(removed.errors))
      })
      .post(Api.routes.knowledge.reindex.path, async (c) => {
        const reindexed = await knowledge.reindex(c.req.param("knowledgeBaseID"), Middleware.actorOf(c))
        if (!reindexed) return missingBase()
        return "errors" in reindexed
          ? Http.error("bad_request", errorsText(reindexed.errors))
          : Http.json(reindexed.result)
      })
      .get(Api.routes.knowledge.documents.path, async (c) => {
        const documents = await knowledge.documents(c.req.param("knowledgeBaseID"), Middleware.actorOf(c))
        return documents ? Http.json(documents) : missingBase()
      })
      .post(Api.routes.knowledge.upload.path, async (c) => {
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
        if (bytes.byteLength > Knowledge.MAX_DOCUMENT_BYTES)
          return Http.error("bad_request", `The document is larger than ${Knowledge.MAX_DOCUMENT_BYTES} bytes`, 413)
        const saved = await knowledge.upload(
          c.req.param("knowledgeBaseID"),
          { name, contentType, bytes },
          Middleware.actorOf(c),
        )
        if (!saved) return missingBase()
        return "errors" in saved ? Http.error("bad_request", errorsText(saved.errors)) : Http.json(saved.document, 201)
      })
      .post(Api.routes.knowledge.promote.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.knowledge.promote.body)
        if ("response" in input) return input.response
        const actor = Middleware.actorOf(c)
        const baseID = c.req.param("knowledgeBaseID")
        if (!(await knowledge.get(baseID, actor))) return missingBase()
        const saved = await knowledge.promote(baseID, input.data, actor)
        if (!saved) return Http.error("not_found", "No ready artifact with that ID")
        return "errors" in saved ? Http.error("bad_request", errorsText(saved.errors)) : Http.json(saved.document, 201)
      })
      .get(Api.routes.knowledge.download.path, async (c) => {
        const found = await knowledge.download(
          c.req.param("knowledgeBaseID"),
          c.req.param("documentID"),
          Middleware.actorOf(c),
        )
        if (!found) return Http.error("not_found", "No document with that ID")
        return new Response(found.blob, {
          headers: {
            "Content-Type": found.document.contentType,
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(found.document.name)}`,
          },
        })
      })
      .get(Api.routes.knowledge.documentText.path, async (c) => {
        const text = await knowledge.documentText(
          c.req.param("knowledgeBaseID"),
          c.req.param("documentID"),
          Middleware.actorOf(c),
        )
        return text === undefined ? Http.error("not_found", "No document with that ID") : Http.json({ text })
      })
      .post(Api.routes.knowledge.retryIndexing.path, async (c) => {
        const retried = await knowledge.retryIndexing(
          c.req.param("knowledgeBaseID"),
          c.req.param("documentID"),
          Middleware.actorOf(c),
        )
        if (!retried) return Http.error("not_found", "No document with that ID")
        return "errors" in retried ? Http.error("bad_request", errorsText(retried.errors)) : Http.json(retried.document)
      })
      .delete(Api.routes.knowledge.removeDocument.path, async (c) => {
        const removed = await knowledge.removeDocument(
          c.req.param("knowledgeBaseID"),
          c.req.param("documentID"),
          Middleware.actorOf(c),
        )
        return removed ? Http.empty() : Http.error("not_found", "No document with that ID")
      })
  )
}

function savedBase(saved: Builder.SavedKnowledge, status = 200) {
  return "errors" in saved ? Http.error("bad_request", errorsText(saved.errors)) : Http.json(saved.base, status)
}

function missingBase() {
  return Http.error("not_found", "No knowledge base with that ID")
}

function errorsText(errors: { path: (string | number)[]; message: string }[]) {
  return errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; ")
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}
