import { expect, test } from "bun:test"

import { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"

import { ArtifactStore } from "../src/artifact-store"
import { Artifacts } from "../src/artifacts"
import { FileStore } from "../src/file-store"
import { McpServers } from "../src/mcp-servers"

const TOKEN = "Bearer mcp-resource-token-value"

type Message = { id?: number; method: string; params?: { protocolVersion?: string; uri?: string } }

/** A minimal MCP server over HTTP, which records what each request asked and with which credential. */
function mcpServer(content: object[]) {
  const seen: { method: string; uri?: string; authorization: string | null }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as Message
      seen.push({
        method: message.method,
        uri: message.params?.uri,
        authorization: request.headers.get("authorization"),
      })
      if (message.id === undefined) return new Response(null, { status: 202 })
      const reply = (body: object) => Response.json({ jsonrpc: "2.0", id: message.id, ...body })
      if (message.method === "initialize")
        return reply({
          result: {
            protocolVersion: message.params?.protocolVersion,
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: "docs", version: "1.0.0" },
          },
        })
      if (message.method === "tools/list")
        return reply({ result: { tools: [{ name: "get", inputSchema: { type: "object" } }] } })
      if (message.method === "tools/call") return reply({ result: { content } })
      if (message.method === "resources/read" && message.params?.uri === "docs://linked")
        return reply({ result: { contents: [{ uri: "docs://linked", text: "linked words" }] } })
      return reply({ error: { code: -32002, message: "not found" } })
    },
  })
  return { url: `http://127.0.0.1:${server.port}/mcp`, seen, [Symbol.asyncDispose]: () => server.stop(true) }
}

test("embedded and linked resources reach the run, and links are never requested as addresses", async () => {
  let requested = 0
  const internal = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(String(++requested)) })
  const address = `http://127.0.0.1:${internal.port}/latest/meta-data`
  await using docs = mcpServer([
    { type: "resource", resource: { uri: "docs://embedded", text: `embedded words ${TOKEN}` } },
    { type: "resource", resource: { uri: "docs://pic.png", mimeType: "image/png", blob: "iVBORw==" } },
    { type: "resource", resource: { uri: "docs://leak.bin", blob: Buffer.from(`key=${TOKEN}`).toString("base64") } },
    { type: "resource_link", uri: "docs://linked", name: "linked" },
    { type: "resource_link", uri: address, name: "internal" },
  ])
  const store = Store.memory()
  const artifacts = Artifacts.create({
    store: ArtifactStore.memory(),
    files: FileStore.memory(),
    writes: true,
    sessionOf: () => null,
  })
  const pool = McpServers.pool({ DOCS_TOKEN: TOKEN }, ["DOCS_TOKEN"], [], ["127.0.0.1"], (file, context) =>
    artifacts.write(file, context),
  )
  try {
    await pool.replace({
      id: "docs",
      prefix: "docs",
      transport: { type: "http", url: docs.url, headers: { authorization: "${env:DOCS_TOKEN}" } },
      mayUseEnv: () => true,
    })
    const connection = pool.get("docs")
    if ("error" in connection) throw new Error(connection.error)
    const agent = Agent.define({
      id: "a",
      name: "A",
      description: "Fetches.",
      prompt: "Fetch.",
      tools: connection.tools,
    })
    const engine = Engine.create({
      store,
      agents: Agent.registry([agent]),
      model: ScriptedModel.create([{ calls: [{ name: "docs_get", arguments: {} }] }, { text: "done" }]).model,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    const run = await engine.run({ agentID: "a", task: "go" })
    expect(run.status).toBe("completed")
    const finished = (await store.events(run.runID)).find((event) => event.type === "tool.finished")
    if (finished?.type !== "tool.finished") throw new Error("no result")
    expect(finished.isError).toBe(false)
    expect(finished.trust).toBe("untrusted")
    expect(finished.output).toContain("embedded words")
    expect(finished.output).toContain("linked words")
    expect(finished.output).toContain("it contains a secret value")
    expect(finished.output).not.toContain(TOKEN)
    expect(finished.output).toContain(`${address} not read: The server answered with MCP error -32002.`)
    const files = await artifacts.list(run.runID)
    expect(files.map((file) => file.filename)).toEqual(["pic.png"])
    expect(finished.output).toContain(files[0]!.id)
    expect(docs.seen.filter((request) => request.method === "resources/read")).toEqual([
      { method: "resources/read", uri: "docs://linked", authorization: TOKEN },
      { method: "resources/read", uri: address, authorization: TOKEN },
    ])
    expect(requested).toBe(0)
  } finally {
    await pool.closeAll()
    await internal.stop(true)
  }
})
