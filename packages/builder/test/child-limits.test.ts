/** AGE-25: which version of a child runs, who takes the next turn, and what each run is charged. */
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { adminActor } from "./lib/native"

type Who = "parent" | "child"
interface Seen {
  who: Who
  version: string
}

/**
 * The model of a parent and its child, told apart by their prompts. A parent asked to "delegate" or "handoff" calls
 * the child once. `before` runs ahead of a reply and may hold it back. With `twice`, each agent first makes a call that
 * is refused, so it has a checkpoint to resume from before it does its work.
 */
function scripted() {
  const seen: Seen[] = []
  const hooks: { before?: (seen: Seen) => Promise<void> | void; twice?: boolean } = {}
  const model: Model.Info = {
    id: "scripted",
    async generate(request) {
      const system = String(request.messages[0]!.content)
      const current = { who: system.startsWith("PARENT") ? "parent" : "child", version: system.split(/\s/)[1]! } as Seen
      seen.push(current)
      await hooks.before?.(current)
      const results = request.messages.slice(request.messages.findLastIndex((message) => message.role === "user") + 1)
      const answered = results.filter((message) => message.role === "tool").length
      const mode = ["delegate", "handoff"].find((word) =>
        request.messages.some((message) => message.role === "user" && message.content === word),
      )
      const call = (name: string, args: object) => [
        { id: `call_${seen.length}`, name, arguments: JSON.stringify(args) },
      ]
      const task = { agent: "clerk", description: "look", prompt: "Look it up.", mode }
      const calls =
        hooks.twice && answered === 0
          ? call("nothing", {})
          : current.who === "parent" && mode && answered === (hooks.twice ? 1 : 0) && !results.some(isDone)
            ? call("task", task)
            : undefined
      return {
        message: { role: "assistant", content: calls ? null : "Done.", ...(calls ? { toolCalls: calls } : {}) },
        finishReason: calls ? "tool_calls" : "stop",
        usage: { input: 10, output: 5, total: 15 },
      }
    },
  }
  return { model, seen, hooks }
}

const isDone = (message: Model.Message) => message.role === "assistant" && !message.toolCalls?.length

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-child-limits-"))
  const config = await Config.load({ directory })
  const model = scripted()
  const runs = Store.memory()
  const stores = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    providers: ProviderStore.memory(),
  }
  const builders: Builder.Info[] = []
  const hung = Promise.withResolvers<never>()
  hung.promise.catch(() => undefined)
  /** A builder that dies never renews its lease, so the next one takes its runs over. */
  const open = async (dies = false) => {
    const builder = await Builder.create(config, {
      newInstallMode: "observe",
      ...stores,
      runs: dies ? { ...runs, heartbeat: (owner: string) => runs.heartbeat(owner, 0) } : runs,
      env: {},
      native: { workspaceDir: path.join(directory, "workspace") },
      model: model.model,
      secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
    })
    builders.push(builder)
    await builder.settings.update({ ...builder.settings.get(), permission: { task: "allow" } })
    return builder
  }
  return {
    open,
    model,
    runs,
    hung: hung.promise,
    async [Symbol.asyncDispose]() {
      hung.reject(new Error("The process is gone"))
      await Promise.all(builders.map((builder) => builder.close()))
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const childSpec = (version: string) =>
  AgentSpec.Input.parse({ name: "clerk", prompt: `CHILD ${version}`, mode: "subagent" })

async function team(builder: Builder.Info, limits = {}) {
  const child = await builder.agents.create(childSpec("one"), adminActor)
  if (!("spec" in child)) throw new Error(JSON.stringify(child))
  const input = AgentSpec.Input.parse({ name: "lead", prompt: "PARENT one", subagents: [child.spec.id], limits })
  const parent = await builder.agents.create(input, adminActor)
  if (!("spec" in parent)) throw new Error(JSON.stringify(parent))
  return { child: child.spec, parent: parent.spec }
}

/** Publishes a new child version and moves `production` to it. */
async function move(builder: Builder.Info, id: string) {
  const saved = await builder.agents.update(id, { ...childSpec("two"), revision: 1 })
  if (!saved || !("spec" in saved)) throw new Error(JSON.stringify(saved))
  expect(builder.engine.agents.get(id)!.prompt).toContain("CHILD two")
}

async function ended(runs: Store.Store, runID: string) {
  while ((await runs.get(runID))!.status === "running") await Bun.sleep(5)
  return (await runs.get(runID))!
}

describe("the child bound at admission", () => {
  test("runs although its label moves before the parent calls it", async () => {
    await using ctx = await setup()
    const builder = await ctx.open()
    const { child, parent } = await team(builder)
    let moved = false
    ctx.model.hooks.before = async () => {
      if (moved) return
      moved = true
      await move(builder, child.id)
    }
    const result = await builder.engine.run({ task: "delegate", agentID: parent.id })

    expect(result.status).toBe("completed")
    expect(ctx.model.seen.find((entry) => entry.who === "child")!.version).toBe("one")
    expect((await ctx.runs.children(result.runID))[0]!.snapshot!.target).toMatchObject({ version: 1 })
  })

  test.each(["parent", "child"] as const)(
    "runs after a restart during the %s's model call, although its label moved",
    async (dying) => {
      await using ctx = await setup()
      const first = await ctx.open(true)
      const { child, parent } = await team(first)
      const reached = Promise.withResolvers<void>()
      ctx.model.hooks.twice = true
      // Each dies in its second model call: the parent before it has delegated, the child in the middle of its work.
      let calls = 0
      ctx.model.hooks.before = (entry) => {
        if (entry.who !== dying || ++calls < 2) return
        reached.resolve()
        return ctx.hung
      }
      const run = await first.engine.start({ task: "delegate", agentID: parent.id })
      await reached.promise
      ctx.model.hooks.before = undefined

      const next = await ctx.open()
      await move(next, child.id)
      const before = ctx.model.seen.length
      await next.engine.recover({ resume: true })

      expect((await ended(ctx.runs, run.id)).status).toBe("completed")
      const children = ctx.model.seen.slice(before).filter((entry) => entry.who === "child")
      expect(children.length).toBeGreaterThan(0)
      expect(new Set(children.map((entry) => entry.version))).toEqual(new Set(["one"]))
      expect(await ctx.runs.children(run.id)).toMatchObject([{ status: "completed" }])
    },
  )
})

test("the same lookup delegated and transferred: next turn, versions and charges", async () => {
  await using ctx = await setup()
  const builder = await ctx.open()
  const { child, parent } = await team(builder)
  const turn = async (mode: "delegate" | "handoff") => {
    const session = await builder.engine.createSession({ agentID: parent.id })
    const first = await builder.engine.run({ task: mode, sessionID: session.id })
    return { session, first, children: await ctx.runs.children(first.runID) }
  }
  const delegated = await turn("delegate")
  const transferred = await turn("handoff")
  await move(builder, child.id)
  const next = async (sessionID: string) => {
    const result = await builder.engine.run({ task: "and then?", sessionID })
    return (await ctx.runs.get(result.runID))!
  }
  const afterDelegation = await next(delegated.session.id)
  const afterTransfer = await next(transferred.session.id)

  // Naming another version after the transfer is refused at admission, as for any pinned session.
  await expect(
    builder.admitRun(
      { actor: adminActor, transport: "chat" },
      { task: "and then?", sessionID: transferred.session.id, version: 2 },
    ),
  ).rejects.toThrow("pinned to version 1")

  // Asking for information keeps the conversation; a transfer moves it, at the version that took it.
  expect(afterDelegation).toMatchObject({ agentID: parent.id, snapshot: { target: { version: 1 } } })
  expect(afterTransfer).toMatchObject({ agentID: child.id, snapshot: { target: { version: 1 } } })
  expect(ctx.model.seen.at(-1)).toEqual({ who: "child", version: "one" })
  for (const { first, children } of [delegated, transferred]) {
    expect(children).toHaveLength(1)
    expect(children[0]).toMatchObject({ agentID: child.id, snapshot: { target: { version: 1 } } })
    expect(children[0]!.usage.total).toBe(15)
    const own = Store.ownUsage([(await ctx.runs.get(first.runID))!, ...children])
    expect([...own.values()].reduce((sum, usage) => sum + usage.total, 0)).toBe(first.usage.total)
  }
  // The delegation costs one more reply: the supervisor's answer.
  expect(delegated.first.usage.total).toBe(45)
  expect(transferred.first.usage.total).toBe(30)
})

test("a child taken over after a restart gets no more than the parent's budget gave it", async () => {
  await using ctx = await setup()
  const first = await ctx.open(true)
  const { parent } = await team(first, { maxDelegations: 1, budget: { maxTokens: 100 } })
  expect(first.engine.agents.get(parent.id)!.maxDelegations).toBe(1)
  const reached = Promise.withResolvers<void>()
  ctx.model.hooks.twice = true
  let calls = 0
  ctx.model.hooks.before = (entry) => {
    if (entry.who !== "child" || ++calls < 2) return
    reached.resolve()
    return ctx.hung
  }
  const run = await first.engine.start({ task: "delegate", agentID: parent.id })
  await reached.promise
  ctx.model.hooks.before = undefined
  expect((await ctx.runs.children(run.id))[0]!.snapshot!.limits.maxTokens).toBe(70)

  const next = await ctx.open()
  await next.engine.recover({ resume: true })
  await ended(ctx.runs, run.id)
  const [child] = await ctx.runs.children(run.id)
  expect(child!.status).toBe("completed")
  expect(child!.snapshot!.limits.maxTokens).toBe(70)
  // The refused call, the delegation and the answer, plus the child's two replies.
  expect((await ctx.runs.get(run.id))!.usage.total).toBe(75)
})
