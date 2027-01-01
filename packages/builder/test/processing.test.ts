import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Provider } from "@xone/contracts/provider"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { HttpChannel } from "../src/channel/http"
import { FileStore } from "../src/file-store"
import { MemoryStore } from "../src/memory-store"
import { Processing } from "../src/processing"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { ToolboxStore } from "../src/toolbox-store"
import { document } from "./lib/documents"
import { httpMcp } from "./lib/http-mcp"
import { adminActor } from "./lib/native"

/** Answers every request a model, reranker, OCR, guardrail or tool call can make, and keeps the paths it got. */
function stub() {
  const paths: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      paths.push(url.pathname)
      const body = (await request.json().catch(() => ({}))) as { input?: string[]; documents?: string[] }
      if (url.pathname.endsWith("/embeddings"))
        return Response.json({
          object: "list",
          model: "embed",
          data: (body.input ?? []).map((_, index) => ({ object: "embedding", index, embedding: [1, 0] })),
          usage: { prompt_tokens: 1, total_tokens: 1 },
        })
      if (url.pathname.endsWith("/chat/completions"))
        return Response.json({
          id: "c",
          object: "chat.completion",
          created: 0,
          model: "chat",
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"allow":true}' } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        })
      if (url.pathname.endsWith("/rerank"))
        return Response.json({ results: (body.documents ?? []).map((_, index) => ({ index, relevance_score: 1 })) })
      return Response.json({ ok: true })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  return { paths, origin, host: `127.0.0.1:${server.port}`, [Symbol.asyncDispose]: () => server.stop(true) }
}

async function setup(models: Awaited<ReturnType<typeof stub>>) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-processing-"))
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    toolboxes: ToolboxStore.memory(),
    memoryStore: MemoryStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } } as SecretBox.Keyring,
    resolveSecret: () => "a-secret-value",
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
  })
  const configure = async (patch: Record<string, unknown>) => {
    const saved = await builder.settings.update(
      Settings.UpdateInput.parse({
        ...builder.settings.get(),
        egress: { approvedInternalHosts: ["127.0.0.1"] },
        ...patch,
      }),
    )
    if ("errors" in saved || "conflict" in saved) throw new Error(JSON.stringify(saved))
  }
  const provider = await builder.providers.create(
    Provider.CreateInput.parse({
      name: "Own model",
      models: ["chat"],
      apiKey: "sk-test-0000000000",
      baseUrl: `${models.origin}/v1`,
    }),
  )
  if (!("provider" in provider)) throw new Error(JSON.stringify(provider))
  const facts = async (type: "config.processing.observed" | "config.processing.refused") =>
    (await builder.auditConfig({ limit: 1000 })).items.filter((item) => item.type === type).map((item) => item.target)
  return {
    builder,
    providerID: provider.provider.id,
    configure,
    facts,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const ask = { messages: [{ role: "user" as const, content: "hello" }] }

const agentOn = (provider: string) => ({
  id: Id.create("agent"),
  name: "caller",
  description: "",
  prompt: "",
  tools: [],
  maxSteps: 1,
  mode: "primary" as const,
  provider,
})

const approved = (host: string) => ({ host, location: "Vietnam", operator: "Our team", approved: true })

describe("processing locations", () => {
  test("existing installs observe with no location stated, and approval needs a location", () => {
    expect(Settings.Info.parse({}).processing).toEqual({ mode: "observe", services: [] })
    expect(Settings.Info.safeParse({ processing: { services: [{ host: "a.test", approved: true }] } }).success).toBe(
      false,
    )
  })

  test("observe records what would have been refused and lets it through", async () => {
    await using models = stub()
    await using app = await setup(models)
    await app.configure({})
    const model = app.builder.engine.modelFor(agentOn(app.providerID))
    expect((await model.generate(ask)).message.content).toBe('{"allow":true}')
    await model.generate(ask)
    expect(await app.facts("config.processing.observed")).toEqual([`model ${models.host}`])
  })

  test("a model the customer hosts is approved like any other", async () => {
    await using models = stub()
    await using app = await setup(models)
    await app.configure({ processing: { mode: "enforce", services: [approved(models.host)] } })
    await app.builder.engine.modelFor(agentOn(app.providerID)).generate(ask)
    expect(models.paths).toEqual(["/v1/chat/completions"])
    expect(await app.facts("config.processing.refused")).toEqual([])
    const agent = await app.builder.agents.create(
      AgentSpec.Info.parse({ id: Id.create("agent"), name: "located", instructions: "x", provider: app.providerID }),
      adminActor,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const version = (await app.builder.agents.versions(agent.spec.id, adminActor))![0]!
    const release = await app.builder.agents.release(agent.spec.id, version.version)
    expect(JSON.stringify(release)).toContain('"location":"Vietnam"')
  })

  test("enforce refuses models, judges and HTTP guardrails, and builders cannot publish with them", async () => {
    await using models = stub()
    await using app = await setup(models)
    await app.configure({ processing: { mode: "enforce", services: [] } })
    const model = app.builder.engine.modelFor(agentOn(app.providerID))
    await expect(model.generate(ask)).rejects.toThrow("is not approved")

    const guard = async (name: string, spec: object) => {
      const saved = await app.builder.registry.create(
        Registry.Input.parse({ kind: "guardrail", name, description: "", spec }),
        adminActor,
      )
      if (!("item" in saved)) throw new Error(JSON.stringify(saved))
      return app.builder.registry.testGuardrail(saved.item.id, { content: "hi", stage: "output" })
    }
    const judged = await guard("judge", { type: "classifier", provider: app.providerID, rubric: "No insults." })
    expect(judged?.findings[0]?.reason).toContain("is not approved")
    const checked = await guard("shield", {
      type: "http",
      url: `${models.origin}/shield`,
      verdict: { pointer: "/blocked", block: [true] },
    })
    expect(checked?.findings[0]?.reason).toContain("is not approved")

    const agent = await app.builder.agents.create(
      AgentSpec.Info.parse({ id: Id.create("agent"), name: "nowhere", instructions: "x", provider: app.providerID }),
      adminActor,
    )
    expect(JSON.stringify(agent)).toContain("is not approved for processing")

    expect(models.paths).toEqual([])
    const refused = await app.facts("config.processing.refused")
    expect(refused).toContain(`model ${models.host}`)
    expect(refused).toContain(`judge ${models.host}`)
    expect(refused).toContain(`guardrail ${models.host}`)
  })

  test("enforce refuses embedding of documents and memories, reranking and OCR", async () => {
    await using models = stub()
    await using other = stub()
    await using app = await setup(models)
    const embedding = { provider: app.providerID, model: "embed" }
    await app.configure({
      processing: { mode: "enforce", services: [] },
      knowledge: { embedding, ocr: { url: `${other.origin}/v1/convert/source` } },
      memory: { embedding },
    })
    const base = await app.builder.knowledge.create(
      { name: "Docs", description: "", visibility: "private" },
      adminActor,
    )
    if (!("base" in base)) throw new Error("base was refused")
    const upload = (name: string, contentType: string, bytes: Uint8Array<ArrayBuffer>) =>
      app.builder.knowledge.upload(base.base.id, { name, contentType, bytes }, adminActor)
    await upload("notes.txt", "text/plain", new TextEncoder().encode("refund policy"))
    await upload("scan.pdf", "application/pdf", await document("pdf"))
    await app.builder.knowledge.settled()
    await app.builder.memoryStore.save("user:usr_a/agent:agt_a", "prefers trains")
    await app.builder.memory.settled()
    expect(models.paths).toEqual([])
    expect(other.paths).toEqual([])
    const refused = await app.facts("config.processing.refused")
    expect(refused).toContain(`embedding ${models.host}`)
    expect(refused).toContain(`ocr ${other.host}`)

    // Reranking needs a hybrid search, so the embedding host is approved and the reranker's is not.
    await app.configure({
      processing: { mode: "enforce", services: [approved(models.host)] },
      knowledge: { embedding, reranker: { url: `${other.origin}/rerank` } },
    })
    await upload("more.txt", "text/plain", new TextEncoder().encode("another refund policy"))
    await app.builder.knowledge.settled()
    expect(await app.builder.knowledge.search({ q: "refund", limit: 5 }, adminActor)).not.toEqual([])
    expect(other.paths).toEqual([])
    expect(await app.facts("config.processing.refused")).toContain(`reranking ${other.host}`)
  })

  test("enforce refuses tool calls, MCP servers and webhooks", async () => {
    await using models = stub()
    await using app = await setup(models)
    const mcp = httpMcp()
    await app.configure({
      processing: { mode: "enforce", services: [] },
      webhooks: { targets: [{ url: `${models.origin}/hook`, secretRef: "HOOK_SECRET" }] },
    })

    const api = await app.builder.toolboxes.create(
      Toolbox.Input.parse({
        name: "orders",
        prefix: "orders",
        enabled: true,
        sources: [
          {
            type: "api",
            id: "orders-api",
            name: "Orders",
            baseUrl: models.origin,
            allowHosts: ["127.0.0.1"],
            operations: [{ name: "list", method: "GET", path: "/orders", description: "List.", risk: "read" }],
          },
        ],
      }),
      adminActor,
    )
    if (!("detail" in api)) throw new Error(JSON.stringify(api))
    const called = await app.builder.toolboxes.test(
      api.detail.id,
      { operation: "list", arguments: {}, confirm: false },
      adminActor,
    )
    expect(JSON.stringify(called)).toContain("is not approved")

    const remote = await app.builder.toolboxes.create(
      Toolbox.Input.parse({
        name: "remote",
        prefix: "remote",
        enabled: true,
        sources: [
          { type: "mcp", id: "remote", name: "Remote", transport: { type: "http", url: mcp.url, headers: {} } },
        ],
      }),
      adminActor,
    )
    if (!("detail" in remote)) throw new Error(JSON.stringify(remote))
    const listed = await app.builder.toolboxes.testSource(remote.detail.id, {}, adminActor)
    expect(JSON.stringify(listed)).toContain("errors")
    expect(mcp.seen).toEqual([])

    // A publish emits the webhook.
    const prompt = await app.builder.registry.create(
      Registry.Input.parse({ kind: "prompt", name: "greeting", description: "", spec: { body: "Hello." } }),
      adminActor,
    )
    if (!("item" in prompt)) throw new Error(JSON.stringify(prompt))
    await app.builder.registry.publish(prompt.item.id, {}, adminActor)
    await Bun.sleep(100)

    expect(models.paths).toEqual([])
    const refused = await app.facts("config.processing.refused")
    expect(refused).toContain(`tool ${models.host}`)
    expect(refused).toContain(`mcp ${new URL(mcp.url).host}`)
    expect(refused).toContain(`webhook ${models.host}`)
    await mcp[Symbol.asyncDispose]()
  })

  test("the channel and push transports refuse through the same gate", async () => {
    await using target = stub()
    const recorded: string[] = []
    const processing = Processing.create({
      settings: () => Settings.Info.parse({ processing: { mode: "enforce" } }),
      record: async (_, fact) => recorded.push(fact),
    })
    const channel = HttpChannel.create({
      approvedInternalHosts: () => ["127.0.0.1"],
      gate: processing.gate("channel"),
    })
    await expect(
      channel.send({ url: new URL(`${target.origin}/messages`), secret: "s".repeat(32) }, { key: "k" } as never),
    ).rejects.toThrow("is not approved")
    expect(() => processing.check("push", `${target.origin}/push`)).toThrow("is not approved")
    expect(target.paths).toEqual([])
    expect(recorded).toEqual([`channel ${target.host}`, `push ${target.host}`])
  })
})
