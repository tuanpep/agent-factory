import { describe, expect, test } from "bun:test"

import { Config } from "@xone/agent/config"
import { Store } from "@xone/agent/store"
import { Settings } from "@xone/contracts/settings"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { KnowledgeStore } from "../src/knowledge-store"
import { RegistryStore } from "../src/registry-store"
import { document } from "./lib/documents"
import { adminActor } from "./lib/native"

type Request = {
  sources: { kind: string; filename: string; base64_string: string }[]
  options: { to_formats: string[]; md_page_break_placeholder: string }
}

const TABLE = "# Caps\n\n| Route | Cap |\n| --- | --- |\n| Domestic | 3000000 VND |"

/** docling-serve's convert endpoint on port 0, answering with these pages. */
function docling(pages: string[], respond?: () => Response | Promise<Response>) {
  const requests: (Request & { key: string | null })[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as Request
      requests.push({ ...body, key: request.headers.get("x-api-key") })
      if (respond) return respond()
      return Response.json({
        status: "success",
        document: { md_content: pages.join(`\n\n${body.options.md_page_break_placeholder}\n\n`) },
      })
    },
  })
  return {
    requests,
    url: `http://127.0.0.1:${server.port}/v1/convert/source`,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}

/** A one-page PDF without any text, as a scanner makes it. */
function scan() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
  ]
  let body = "%PDF-1.4\n"
  const offsets = objects.map((object, index) => {
    const offset = body.length
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = body.length
  body += `xref\n0 4\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`
  return new TextEncoder().encode(`${body}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
}

async function setup() {
  const knowledgeStore = KnowledgeStore.memory()
  const builder = await Builder.create(await Config.load({ directory: import.meta.dir }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    native: { workspaceDir: import.meta.dir },
    runs: Store.memory(),
    files: FileStore.memory(),
    knowledgeStore,
    resolveSecret: (name) => (name === "OCR_KEY" ? "ocr-token-value" : undefined),
  })
  const saved = await builder.knowledge.create({ name: "Docs", description: "", visibility: "private" }, adminActor)
  if (!("base" in saved)) throw new Error("base was refused")
  const id = saved.base.id
  const configure = async (url: string | undefined) => {
    const settings = builder.settings.get()
    await builder.settings.update({
      ...settings,
      egress: { approvedInternalHosts: ["127.0.0.1"] },
      knowledge: { ...settings.knowledge, ocr: url ? { url, apiKeyRef: "OCR_KEY", timeoutMs: 5000 } : undefined },
    })
  }
  const upload = (name: string, bytes: Uint8Array<ArrayBuffer>) =>
    builder.knowledge.upload(id, { name, contentType: "application/pdf", bytes }, adminActor)
  const uploaded = async (name: string, bytes: Uint8Array<ArrayBuffer>) => {
    const result = await upload(name, bytes)
    if (!result || !("document" in result)) throw new Error(JSON.stringify(result))
    return result.document
  }
  const state = async () => (await builder.knowledge.index(id, adminActor))!.documents[0]!
  const search = (q: string) => builder.knowledge.search({ q }, adminActor)
  return { id, builder, knowledgeStore, configure, upload, uploaded, state, search }
}

describe("knowledge OCR", () => {
  test("is off by default, and a scan is then refused", async () => {
    expect(Settings.Info.parse({}).knowledge.ocr).toBeUndefined()
    const { upload, uploaded } = await setup()
    expect(await upload("scan.pdf", scan())).toEqual({
      errors: [{ path: ["file"], message: expect.stringContaining("No text found") }],
    })
    expect(await uploaded("policy.pdf", await document("pdf"))).not.toHaveProperty("indexing")
  })

  test("makes a scanned PDF searchable in the background, with pages and tables", async () => {
    await using server = docling(["Cover", TABLE])
    const { id, builder, configure, uploaded, state, search } = await setup()
    await configure(server.url)

    const scanned = await uploaded("scan.pdf", scan())
    expect(scanned).toMatchObject({ indexing: "running", chunks: 0, chars: 0 })
    await builder.knowledge.settled()

    expect(await state()).toMatchObject({ embedding: "off" })
    expect((await search("domestic"))[0]).toMatchObject({ page: 2, heading: "Caps", text: TABLE })
    expect(await builder.knowledge.documentText(id, scanned.id, adminActor)).toContain("| Domestic | 3000000 VND |")
    expect(server.requests[0]!.key).toBe("ocr-token-value")
    expect(Buffer.from(server.requests[0]!.sources[0]!.base64_string, "base64")).toEqual(Buffer.from(scan()))

    // A rebuild uses what was read, without asking again, also once the service is gone.
    await configure(undefined)
    const settings = builder.settings.get()
    await builder.settings.update({ ...settings, knowledge: { ...settings.knowledge, context: false } })
    expect(await builder.knowledge.reindex(id, adminActor)).toMatchObject({ result: { documents: 1 } })
    expect((await search("domestic"))[0]).toMatchObject({ page: 2, text: TABLE })
    expect(server.requests).toHaveLength(1)
  })

  test("keeps the text layer when the service fails, and a retry reads the document", async () => {
    let broken = true
    await using server = docling([], () =>
      broken
        ? new Response("no", { status: 500 })
        : Response.json({ status: "success", document: { md_content: TABLE } }),
    )
    const { id, builder, configure, uploaded, state, search } = await setup()
    await configure(server.url)
    const policy = await uploaded("policy.pdf", await document("pdf"))
    expect(await search("economy")).toHaveLength(1)
    await builder.knowledge.settled()
    expect(await state()).toMatchObject({ embedding: "failed", error: expect.stringContaining("status 500") })
    expect(await search("economy")).toHaveLength(1)

    broken = false
    await builder.knowledge.retryIndexing(id, policy.id, adminActor)
    await builder.knowledge.settled()
    expect(await state()).not.toHaveProperty("error")
    expect((await search("domestic"))[0]!.text).toBe(TABLE)
  })

  test("marks a scan failed rather than indexed, and reindex reads it once the service answers", async () => {
    await using empty = docling([""])
    await using server = docling(["Readable now"])
    const { id, builder, configure, uploaded, state, search } = await setup()
    await configure(empty.url)
    await uploaded("scan.pdf", scan())
    await builder.knowledge.settled()
    expect(await state()).toMatchObject({ embedding: "failed", chunks: 0 })

    await configure(server.url)
    await builder.knowledge.reindex(id, adminActor)
    await builder.knowledge.settled()
    expect(await search("readable")).toHaveLength(1)
  })

  test("sends only PDFs, and nothing to an internal host without approval", async () => {
    await using server = docling(["never"])
    const { builder, configure, uploaded } = await setup()
    await configure(server.url)
    const settings = builder.settings.get()
    await builder.settings.update({ ...settings, egress: { approvedInternalHosts: [] } })
    await uploaded("notes.txt", new TextEncoder().encode("plain notes"))
    await uploaded("policy.pdf", await document("pdf"))
    await builder.knowledge.settled()
    expect(server.requests).toHaveLength(0)
    const documents = await builder.knowledge.index((await builder.knowledge.list(adminActor))[0]!.id, adminActor)
    expect(documents!.documents.map((entry) => entry.embedding).toSorted()).toEqual(["failed", "off"])
  })
})
