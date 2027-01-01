/** AGE-26: completion rules as stored agents declare them, judged through the existing scorer. */
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Completion } from "@xone/contracts/completion"
import { Id } from "@xone/contracts/id"
import { Provider } from "@xone/contracts/provider"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { Scoring } from "../src/scoring"
import { RegistryStore } from "../src/registry-store"

const usage = { input: 10, output: 5, total: 15 }
const reply = (content: string): Model.Response => ({
  message: { role: "assistant", content },
  finishReason: "stop",
  usage,
})

const actor = { id: Id.create("user"), role: "admin" as const, name: "Admin", email: "admin@example.com" }

const rubric = (judge: Partial<Completion.Judge> = {}) => ({
  enabled: true,
  judge: { rubric: { version: 3, text: "Names the amount." }, threshold: 0.5, maxCost: 1, ...judge },
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-completion-"))
  const judged: Model.Request[] = []
  const answered: Model.Request[] = []
  let score = 1
  const model: Model.Info = {
    id: "test-model",
    generate: async (request) => {
      if (!String(request.messages[0]?.content).startsWith("You are an evaluation judge")) {
        answered.push(request)
        return reply("The answer.")
      }
      judged.push(request)
      return reply(JSON.stringify({ value: score, reason: "Checked" }))
    },
  }
  const runs = Store.memory()
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs,
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    model,
  })
  const price = { inputPerMTok: 1, outputPerMTok: 1 }
  const created = await builder.providers.create(
    Provider.CreateInput.parse({
      name: "judging",
      models: ["priced", "unlisted"],
      pricing: { priced: price },
      apiKey: "synthetic-key",
    }),
  )
  if (!("provider" in created)) throw new Error(JSON.stringify(created))
  const provider = created.provider.id
  const save = (name: string, completion?: unknown) =>
    builder.agents.create(
      AgentSpec.Input.parse({ name, prompt: "Help.", provider, ...(completion ? { completion } : {}) }),
    )
  const saved = async (name: string, completion?: unknown) => {
    const result = await save(name, completion)
    if (!("spec" in result)) throw new Error(JSON.stringify(result))
    return result.spec
  }
  return {
    builder,
    provider,
    save,
    saved,
    judged,
    answered,
    score: (value: number) => void (score = value),
    async run(agentID: string) {
      const result = await builder.engine.run({ task: "How much?", agentID })
      return { info: (await runs.get(result.runID))!, events: await runs.events(result.runID) }
    },
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

describe("completion policy", () => {
  test("a flagged run fails the success checks of scorers", async () => {
    await using ctx = await setup()
    const agent = await ctx.saved("judged", rubric())
    ctx.score(0)
    const { info, events } = await ctx.run(agent.id)

    expect(Scoring.outputValid(info).value).toBe(0)
    expect(Scoring.evaluateAssertion({ type: "finished_ok" }, info, events).value).toBe(0)
  })

  test("a disabled policy asks no judge and leaves the run as it was", async () => {
    await using ctx = await setup()
    const plain = await ctx.saved("plain")
    const off = await ctx.saved("off", { ...rubric(), enabled: false })
    ctx.score(0)

    const first = await ctx.run(plain.id)
    const second = await ctx.run(off.id)

    expect(second.info).toMatchObject({ status: "completed", stopReason: "completed", answer: first.info.answer })
    expect(second.events.map((event) => event.type)).toEqual(first.events.map((event) => event.type))
    expect(ctx.judged).toHaveLength(0)
    expect(ctx.answered).toHaveLength(2)
  })

  test("an enabled rubric is judged by the scorer's prompt, and an unmet one gives one turn", async () => {
    await using ctx = await setup()
    const agent = await ctx.saved("judged", rubric())
    ctx.score(0.1)

    const { info, events } = await ctx.run(agent.id)

    expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unmet" })
    expect(ctx.answered).toHaveLength(2)
    expect(ctx.judged).toHaveLength(2)
    expect(String(ctx.judged[0]!.messages[1]!.content)).toContain("Names the amount.")
    expect(String(ctx.judged[0]!.messages[1]!.content)).toContain("Final answer:\nThe answer.")
    expect(events.filter((event) => event.type === "completion.evaluated")).toEqual([
      expect.objectContaining({ outcome: "unmet", rubricVersion: 3, score: 0.1, reason: "Checked" }),
      expect.objectContaining({ outcome: "unmet", next: "publish" }),
    ])
    // Priced by the provider, and counted as the run's own cost.
    expect(info.usage.cost).toBeGreaterThan(0)
  })

  test("a judge without a price is never called", async () => {
    await using ctx = await setup()
    const agent = await ctx.saved("unpriced", rubric({ model: "unlisted" }))

    const { info, events } = await ctx.run(agent.id)

    expect(info.stopReason).toBe("criteria_unverified")
    expect(events).toContainEqual(expect.objectContaining({ type: "completion.evaluated", unavailable: "unpriced" }))
    expect(ctx.judged).toHaveLength(0)
  })

  test("refuses a judge the providers do not approve, and rules with nothing to check", async () => {
    await using ctx = await setup()

    for (const judge of [{ model: "other" }, { provider: Id.create("provider") }]) {
      const result = await ctx.save(`bad ${JSON.stringify(judge).length}`, rubric(judge))
      const errors =
        "spec" in result
          ? (await ctx.builder.agents.draft(result.spec.id))?.errors
          : "errors" in result
            ? result.errors
            : undefined
      expect(errors?.[0]?.path.slice(0, 2)).toEqual(["completion", "judge"])
    }
    expect(AgentSpec.Input.safeParse({ name: "empty", completion: { enabled: true } }).success).toBe(false)
    expect(
      AgentSpec.Input.safeParse({ name: "blank", completion: rubric({ rubric: { version: 1, text: " " } }) }).success,
    ).toBe(false)
  })

  test("further corrections are opt-in, and an agent without the field keeps its hash", async () => {
    await using ctx = await setup()
    const one = await ctx.saved("one", rubric())
    const three = await ctx.saved("three", { ...rubric(), maxCorrections: 3 })
    ctx.score(0.1)

    expect(Object.keys(one.completion!)).not.toContain("maxCorrections")
    await ctx.run(one.id)
    expect(ctx.judged).toHaveLength(2)
    await ctx.run(three.id)
    expect(ctx.judged).toHaveLength(6)
    for (const maxCorrections of [0, 4, 1.5])
      expect(AgentSpec.Input.safeParse({ name: "a", completion: { ...rubric(), maxCorrections } }).success).toBe(false)

    await ctx.builder.agents.publish(three.id, {}, actor)
    expect(ctx.builder.agents.release(three.id, 1)!.manifest.agent.completion).toMatchObject({ maxCorrections: 3 })
  })

  test("a release pins the rules and the judge's model; one without them is what it was", async () => {
    await using ctx = await setup()
    const plain = await ctx.saved("plain")
    const agent = await ctx.saved("released", rubric())
    const without = await ctx.builder.agents.publish(plain.id, {}, actor)
    const version = await ctx.builder.agents.publish(agent.id, {}, actor)
    if (!without || !("version" in without) || !version || !("version" in version)) throw new Error("not published")
    const manifest = (id: string) => ctx.builder.agents.release(id, 1)!

    expect(JSON.stringify(manifest(plain.id))).not.toContain("completion")
    expect(Object.keys(plain)).not.toContain("completion")
    expect(without.version.hash).toBe(Hash.agent(plain))
    expect(manifest(agent.id).manifest.agent.completion).toEqual({
      enabled: true,
      evidence: [],
      judge: { ...rubric().judge, timeoutSeconds: 30, provider: ctx.provider, model: "priced" },
    })
    expect(await ctx.builder.providers.remove(ctx.provider)).toMatchObject({ errors: expect.anything() })

    ctx.score(1)
    const { info } = await ctx.run(agent.id)
    expect(info).toMatchObject({ stopReason: "completed", snapshot: { target: { kind: "version", version: 1 } } })
    expect(ctx.judged).toHaveLength(1)
  })
})
