import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Event } from "@xone/contracts/event"
import { Registry } from "@xone/contracts/registry"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

/** Synthetic. `MARK` is the part no surface may show, even as a fragment. */
const SECRET = "sk-synthetic-AGE8-canary-000111222"
const MARK = "canary-000"

if (!url) console.log("Skipping the PostgreSQL safe output tests: XONE_TEST_DATABASE_URL is not set")

/** A reply as scripted, or one whose tool arguments are raw text that need not be JSON. */
type Reply = ScriptedModel.Reply & { raw?: string }

const decision = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "notes"],
  properties: {
    decision: { type: "string", enum: ["approve", "review"] },
    notes: { type: "array", items: { type: "string" } },
  },
}
const coded = {
  type: "object",
  additionalProperties: false,
  required: ["code"],
  properties: { code: { type: "string", minLength: 10 } },
}
const submit = (args: object, text?: string): Reply => ({
  ...(text === undefined ? {} : { text }),
  calls: [{ name: "submit_result", arguments: args }],
})

async function stores(adapter: "memory" | "postgres") {
  if (adapter === "memory")
    return {
      runs: Store.memory(),
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      identity: IdentityStore.memory(),
      close: async () => {},
    }
  const database = await tmpDatabase()
  const setup = Database.open(database.url)
  await Migrations.applyAll(setup, [
    PostgresStore.migration,
    PostgresAgentStore.migration,
    PostgresRegistryStore.migration,
    PostgresIdentityStore.migration,
  ])
  await setup.close()
  const sql = Database.open(database.url)
  return {
    runs: PostgresStore.connect(sql),
    agents: PostgresAgentStore.connect(sql),
    registry: PostgresRegistryStore.connect(sql),
    identity: PostgresIdentityStore.connect(sql),
    close: async () => {
      await sql.close()
      await database[Symbol.asyncDispose]()
    },
  }
}

async function start(adapter: "memory" | "postgres") {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-safe-output-"))
  const config = await Config.load({ directory })
  const set = await stores(adapter)
  const script: Reply[] = []
  const requests: Model.Request[] = []
  let ready = Promise.resolve()
  const answer = async (request: Model.Request) => {
    await ready
    requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
    const reply = script.shift()
    const response = await ScriptedModel.create(reply ? [reply] : []).model.generate(request)
    // Call IDs stay unique across replies, as a provider's do.
    const calls = response.message.toolCalls?.map((call, index) => ({
      ...call,
      id: `call_${requests.length}_${index}`,
      ...(reply?.raw === undefined ? {} : { arguments: reply.raw }),
    }))
    return { ...response, message: { ...response.message, ...(calls ? { toolCalls: calls } : {}) } }
  }
  const model: Model.Info = {
    id: "scripted",
    generate: answer,
    async stream(request, onDelta) {
      const response = await answer(request)
      const text = response.message.content ?? ""
      for (let at = 0; at < text.length; at += 4) onDelta(text.slice(at, at + 4))
      return response
    },
  }
  const checkpoints: unknown[] = []
  const runs: Store.Store = {
    ...set.runs,
    checkpoint: (runID, snapshot) => {
      checkpoints.push(structuredClone(snapshot))
      return set.runs.checkpoint(runID, snapshot)
    },
  }
  const files = FileStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: set.agents,
    registry: set.registry,
    identity: set.identity,
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs,
    model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  const admin = await adminSession(server.url.origin, set.identity)
  const guard = await admin.client.registry.create(
    Registry.Input.parse({
      kind: "guardrail",
      name: "secrets",
      spec: {
        type: "secrets",
        action: "redact",
        formats: ["sk"],
        stages: ["output", "tool.input", "tool.output"],
        onError: "block",
      },
    }),
  )
  await app.settings.update({ ...app.settings.get(), guardrails: [guard.id as `grd_${string}`] })
  const agent = (name: string, output?: object) =>
    admin.client.agent.create(
      AgentSpec.Input.parse({ name, prompt: "You review claims.", ...(output ? { io: { output } } : {}) }),
    )
  const agents = {
    plain: await agent("plain"),
    reviewer: await agent("reviewer", {
      schema: decision,
      files: [{ name: "report.pdf", mediaType: "application/pdf", required: true }],
    }),
    coded: await agent("coded", { schema: coded }),
  }

  /** Runs one scripted case through the client and gathers every place its content can surface. */
  async function run(name: keyof typeof agents, replies: Reply[]) {
    script.splice(0, script.length, ...replies)
    requests.length = 0
    checkpoints.length = 0
    const logs: string[] = []
    const spies = (["error", "warn", "log", "info", "debug"] as const).map((level) =>
      spyOn(console, level).mockImplementation(
        (...args) => void logs.push(args.map((arg) => Bun.inspect(arg)).join(" ")),
      ),
    )
    const live: Event.Streamed[] = []
    const engine: Event.Streamed[] = []
    const stop = app.engine.subscribeAll((event) => engine.push(event))
    // The model waits until the client follows the run, so no live delta is missed.
    const following = Promise.withResolvers<void>()
    ready = following.promise
    const session = await admin.client.session.create({ agentID: agents[name].id })
    const created = await admin.client.run.create({
      task: "Review the claim.",
      agentID: agents[name].id,
      sessionID: session.id,
    })
    await admin.client.run.events(created.id, {
      onEvent(event) {
        live.push(event)
        following.resolve()
      },
    })
    const info = await admin.client.run.get(created.id)
    const events = await runs.events(created.id)
    const api = {
      info,
      list: (await admin.client.run.list()).items,
      session: await admin.client.session.get(session.id),
      artifacts: await admin.client.run.artifacts(created.id),
    }
    const exports = new TextDecoder().decode((await admin.client.agent.export(agents[name].id)).content)
    stop()
    spies.forEach((spy) => spy.mockRestore())
    const messages = await runs.messages(created.id)
    const deltas = (seen: Event.Streamed[]) =>
      seen.flatMap((event) => (event.type === "text.delta" ? [event.delta] : [])).join("")
    return {
      info,
      deltas: deltas(live),
      surfaces: {
        live: JSON.stringify([live, engine, deltas(live), deltas(engine)]),
        stored: JSON.stringify(events),
        checkpoint: JSON.stringify(checkpoints),
        messages: JSON.stringify(messages),
        api: JSON.stringify(api),
        logs: logs.join("\n"),
        exports,
        requests: JSON.stringify(requests),
      },
    }
  }

  return {
    run,
    async close() {
      server.stop(true)
      await app.close()
      await set.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

type Result = Awaited<ReturnType<Awaited<ReturnType<typeof start>>["run"]>>

/** Names every surface that shows the secret, so a failure says where it leaked. */
const leaks = (result: Result) =>
  Object.entries(result.surfaces).flatMap(([name, text]) => (text.includes(MARK) ? [name] : []))

for (const adapter of ["memory", "postgres"] as const) {
  describe.skipIf(adapter === "postgres" && !url)(`safe output on the ${adapter} store`, () => {
    let server: Awaited<ReturnType<typeof start>>
    beforeAll(async () => {
      server = await start(adapter)
    })
    afterAll(async () => {
      await server?.close()
    })

    test("a secret split across deltas never appears, even partly", async () => {
      const result = await server.run("plain", [{ text: `The key is ${SECRET}.` }])
      expect(result.info).toMatchObject({ status: "completed", answer: "The key is ***." })
      expect(result.deltas).toBe("The key is ***.")
      expect(leaks(result)).toEqual([])
      expect(result.surfaces.live).not.toContain("sk-s")
    })

    test("nested sensitive fields are redacted and the decision stays valid", async () => {
      const result = await server.run("reviewer", [
        submit({ decision: "review", notes: ["ok", `line\n${SECRET}`] }, `Using ${SECRET}`),
        { text: "No report." },
      ])
      expect(result.info).toMatchObject({
        status: "completed",
        output: { decision: "review", notes: ["ok", "line\n***"] },
      })
      expect(leaks(result)).toEqual([])
    })

    test("a redaction that breaks a required property publishes no object", async () => {
      const result = await server.run("coded", [submit({ code: SECRET })])
      expect(result.info.status).toBe("failed")
      expect(result.info.output).toBeUndefined()
      expect(result.info.answer).toContain("redacting it broke the output schema")
      expect(leaks(result)).toEqual([])
    })

    test("malformed JSON until the retries run out leaves no raw text", async () => {
      const raw = `{"decision": "${SECRET}`
      const result = await server.run("reviewer", [
        { ...submit({}), raw },
        { ...submit({}), raw },
      ])
      expect(result.info.status).toBe("failed")
      expect(result.info.output).toBeUndefined()
      expect(leaks(result)).toEqual([])
      expect(result.surfaces.stored).not.toContain('decision\\": ')
    })

    test("a refusal is reported as a refusal", async () => {
      const result = await server.run("reviewer", [{ refusal: `I will not handle ${SECRET}` }])
      expect(result.info).toMatchObject({ status: "failed", stopReason: "refusal" })
      expect(result.info.answer).toBe("The model refused to answer: I will not handle ***")
      expect(result.info.output).toBeUndefined()
      expect(leaks(result)).toEqual([])
    })

    test("a valid result missing its PDF keeps the decision with exactly one warning", async () => {
      const value = { decision: "approve", notes: ["within limit"] }
      const result = await server.run("reviewer", [submit(value, `Checked ${SECRET}`), { text: "No report." }])
      expect(result.info).toMatchObject({ status: "completed", output: value })
      expect(result.info.warnings).toEqual(["Required output file 'report.pdf' is missing."])
      expect(leaks(result)).toEqual([])
    })
  })
}
