import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Settings } from "@xone/contracts/settings"
import type { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { MemoryStore } from "../src/memory-store"
import { RegistryStore } from "../src/registry-store"
import { adminActor, publishNative } from "./lib/native"

// Invented: province 079, no real person.
const ID = "079185004321"

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-sensitive-"))
  const scripted = ScriptedModel.create(script)
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    memoryStore: MemoryStore.memory(),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
  })
  const configure = async (sensitiveData: Partial<Settings.Info["sensitiveData"]>) => {
    const saved = await builder.settings.update(
      Settings.UpdateInput.parse({ ...builder.settings.get(), permission: { "*": "allow" }, sensitiveData }),
    )
    if ("errors" in saved || "conflict" in saved) throw new Error(JSON.stringify(saved))
  }
  const facts = async () =>
    (await builder.auditConfig({ limit: 1000 })).items
      .filter((item) => item.type.startsWith("config.sensitive."))
      .map((item) => `${item.type.slice("config.sensitive.".length)} ${item.target}`)
  /** One run of an agent with a clock tool, and everything recorded about it. */
  const run = async (task: string, tools: Toolbox.NativeTool[] = ["get_current_time"]) => {
    const toolbox = await publishNative(builder, { name: "clock", tools })
    const saved = await builder.agents.create(
      AgentSpec.Info.parse({
        id: Id.create("agent"),
        name: "clerk",
        instructions: "Help.",
        tools: [{ toolbox: toolbox.id, version: toolbox.version }],
      }),
      adminActor,
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    const events: unknown[] = []
    builder.engine.subscribeAll((event) => events.push(event))
    const result = await builder.engine.run({ task, agentID: saved.spec.id })
    return { result, events: JSON.stringify(events) }
  }
  return {
    builder,
    workspace: path.join(directory, "workspace"),
    scripted,
    configure,
    facts,
    run,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const replies = (): ScriptedModel.Reply[] => [{ text: `The card is ${ID}.` }]

describe("sensitive data policy", () => {
  test("an upgrade observes: nothing changes and the kinds found are recorded without values", async () => {
    expect(Settings.Info.parse({}).sensitiveData.mode).toBe("observe")
    await using app = await setup(replies())
    const { result, events } = await app.run(`Check ${ID}`)
    expect(result.answer).toContain(ID)
    expect(events).toContain(ID)
    const facts = await app.facts()
    expect(facts).toContain("observed input national_id,phone")
    expect(facts).toContain("observed output national_id,phone")
    expect(facts.join()).not.toContain(ID)
  })

  test("enforce redacts input and output", async () => {
    await using app = await setup(replies())
    await app.configure({ mode: "enforce" })
    const { result, events } = await app.run(`Check ${ID}`)
    expect(result.answer).toBe("The card is ***.")
    expect(JSON.stringify(app.scripted.requests)).not.toContain(ID)
    expect(events).not.toContain(ID)
    expect(events).toContain("Personal data detected")
  })

  test("enforce redacts what a tool returns before the model or the record sees it", async () => {
    await using app = await setup([
      { calls: [{ name: "read_file", arguments: { filename: "card.txt" } }] },
      { text: "Done." },
    ])
    await Bun.write(path.join(app.workspace, "card.txt"), `holder ${ID}`)
    await app.configure({ mode: "enforce" })
    const { events } = await app.run("Read the card file", ["read_file"])
    expect(events).toContain("holder ***")
    expect(events).not.toContain(ID)
    expect(JSON.stringify(app.scripted.requests)).not.toContain(ID)
    expect(events).toContain('"stage":"tool.output"')
  })

  test("memory is redacted, or refused without naming the value", async () => {
    await using app = await setup()
    const namespace = "user:usr_a/agent:agt_a"
    const byPerson = { source: { by: "user" as const } }
    await app.configure({ mode: "enforce" })
    expect((await app.builder.memoryStore.save(namespace, `card ${ID}`, byPerson)).text).toBe("card ***")
    await app.configure({ mode: "enforce", action: "block" })
    const refusal = await app.builder.memoryStore
      .save(namespace, `second card ${ID}`, byPerson)
      .catch((cause: Error) => cause)
    expect(refusal).toBeInstanceOf(Error)
    expect((refusal as Error).message).toContain("Personal data detected")
    expect((refusal as Error).message).not.toContain(ID)
    expect((await app.facts()).join()).toContain("refused memory.write")
  })

  test("uploads are redacted, or refused without naming the value", async () => {
    await using app = await setup()
    const base = await app.builder.knowledge.create(
      { name: "Docs", description: "", visibility: "private" },
      adminActor,
    )
    if (!("base" in base)) throw new Error("base was refused")
    const upload = (name: string, text: string) =>
      app.builder.knowledge.upload(
        base.base.id,
        { name, contentType: "text/plain", bytes: new TextEncoder().encode(text) },
        adminActor,
      )
    const file = () => app.builder.sensitiveData.file("notes.txt", new TextEncoder().encode(`id ${ID}`))

    await app.configure({})
    expect(await file()).toMatchObject({ bytes: new TextEncoder().encode(`id ${ID}`) })
    await app.configure({ mode: "enforce" })
    expect(await file()).toMatchObject({ bytes: new TextEncoder().encode("id ***") })
    await upload("redacted.txt", `refund for ${ID}`)
    const hits = await app.builder.knowledge.search({ q: "refund", limit: 5 }, adminActor)
    expect(hits.map((hit) => hit.text)).toEqual(["refund for ***"])

    await app.configure({ mode: "enforce", action: "block" })
    const refused = JSON.stringify([await file(), await upload("blocked.txt", `refund for ${ID}`)])
    expect(refused).toContain("Personal data detected")
    expect(refused).not.toContain(ID)
    expect((await app.facts()).join()).not.toContain(ID)
  })
})
