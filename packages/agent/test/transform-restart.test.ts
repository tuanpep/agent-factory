/** AGE-24: a restart bypasses no guardrail or transform, and changes nothing about what is sent or published. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { Transform } from "@xone/contracts/transform"
import type { Wait } from "@xone/contracts/wait"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Guard } from "../src/guard"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL transform restart tests: XONE_TEST_DATABASE_URL is not set")

const adapters = {
  memory: async () => ({ store: Store.memory(), [Symbol.asyncDispose]: async () => {} }),
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresStore.open(database.url)
    return {
      store,
      async [Symbol.asyncDispose]() {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

const owner = { id: "usr_owner", admin: false }

type Declared = Omit<z.input<typeof Transform.Info>, "maxChars">
const transform = (input: Declared) => Transform.Info.parse({ maxChars: 10_000, ...input })

/** A guard that redacts `SECRET`, and stops on `forbidden` or `withheld`. */
const watch: Guard.Guard = {
  id: "watch",
  stages: ["tool.output"],
  onError: "block",
  perValue: true,
  check: ({ content }) =>
    content.includes("forbidden")
      ? { action: "trip" }
      : content.includes("withheld")
        ? { action: "block" }
        : content.includes("SECRET")
          ? { action: "redact", content: content.replaceAll("SECRET", "***") }
          : { action: "allow" },
}

/** One scripted model per agent, told apart by the system prompt, that outlives the engines using it. */
function models(scripts: Record<string, ScriptedModel.Reply[]>) {
  const scripted = Object.fromEntries(Object.entries(scripts).map(([name, s]) => [name, ScriptedModel.create(s)]))
  const model: Model.Info = {
    id: "scripted",
    generate: (request) =>
      scripted[
        Object.keys(scripted).find((name) => String(request.messages[0]!.content).startsWith(name))!
      ]!.model.generate(request),
  }
  return { model, scripted }
}

/** The one pending wait of a run or of its children, once stored. */
async function pending(engine: Engine.Engine): Promise<Wait.Info> {
  for (let tries = 0; tries < 500; tries++) {
    const [found] = await engine.pendingWaits({ id: "usr_admin", admin: true })
    if (found) return found
    await Bun.sleep(5)
  }
  throw new Error("Nothing is waiting")
}

/**
 * Runs one task to the approval it asks for and answers it, in one process or, with `restart`, in a second one that
 * takes the run over while it waits.
 */
async function approve(store: Store.Store, options: Omit<Engine.Options, "store">, restart: boolean) {
  const boot = (dies: boolean) =>
    Engine.create({
      ...options,
      store: dies ? { ...store, heartbeat: (id: string) => store.heartbeat(id, 0) } : store,
      waitPollMs: 20,
    })
  let engine = boot(restart)
  const run = await engine.start({ task: "  go   on  ", userID: owner.id })
  const asked = await pending(engine)
  if (restart) {
    engine.close()
    engine = boot(false)
    await engine.recover({ resume: true })
  }
  await engine.answer(asked.id, { action: "once" }, owner)
  for (let tries = 0; (await store.get(run.id))!.status === "running"; tries++) {
    if (tries > 1000) throw new Error("The run did not finish")
    await Bun.sleep(5)
  }
  return { asked, run: (await store.get(run.id))!, events: await store.events(run.id) }
}

const finished = (events: Event.Info[], tool: string) =>
  events.flatMap((event) =>
    event.type === "tool.finished" && event.tool === tool
      ? [{ output: event.output, isError: event.isError, approval: event.approval, trust: event.trust }]
      : [],
  )

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`transforms across a restart (${name})`, () => {
    /** A lead whose helper needs an approval, so a restart lands before the helper's answer reaches the lead. */
    const delegate = async (answer: string, restart: boolean) => {
      await using made = await make()
      const { model, scripted } = models({
        Lead: [
          { calls: [{ name: "task", arguments: { agent: "helper", description: "work", prompt: "Do it." } }] },
          { text: "Done." },
        ],
        Help: [{ calls: [{ name: "write", arguments: { title: "x" } }] }, { text: answer }],
      })
      const write = Tool.define({
        name: "write",
        description: "Write.",
        input: z.object({ title: z.string() }),
        execute: async () => "ok",
      })
      const agents = Agent.registry([
        Agent.define({
          name: "lead",
          description: "Delegates.",
          prompt: "Lead.",
          tools: [],
          subagents: ["helper"],
          guards: [watch],
          transforms: [
            transform({ id: "slim", type: "project.omit", stage: "tool.output", order: 1, fields: ["drop"] }),
          ],
        }),
        Agent.define({ name: "helper", description: "Helps.", prompt: "Help.", tools: [write], mode: "subagent" }),
      ])
      const options = {
        model,
        agents,
        ruleset: { "*": "allow" as const, write: "ask" as const },
        permissionTimeoutMs: 60_000,
      }
      const done = await approve(made.store, options, restart)
      return {
        status: done.run.status,
        finished: finished(done.events, "task"),
        /** What the lead's model was given back, without the run's own IDs. */
        seen: scripted.Lead!.requests.slice(1).map((request) => request.messages.at(-1)!.content),
      }
    }

    test.each([
      ["redacted and projected", JSON.stringify({ keep: "SECRET", drop: "gone" }), "completed"],
      ["blocked", JSON.stringify({ keep: "withheld" }), "completed"],
      ["tripped", JSON.stringify({ keep: "forbidden" }), "blocked"],
      ["refused by a projector", "not json, SECRET", "completed"],
    ])("a child's result joined after a restart is %s as without one", async (_, answer, status) => {
      const direct = await delegate(answer, false)
      const restarted = await delegate(answer, true)
      expect(restarted).toEqual(direct)
      expect(direct.status).toBe(status as "completed")
      expect(direct.finished).toHaveLength(1)
      expect(JSON.stringify([direct.finished, direct.seen])).not.toMatch(/SECRET|gone|withheld"|forbidden"/)
    })

    /** One agent with a transform at every stage, restarted, or not, while its write waits for approval. */
    const everyStage = async (restart: boolean) => {
      await using made = await make()
      const sent: unknown[] = []
      const { model, scripted } = models({
        Clerk: [
          { calls: [{ name: "read", arguments: {} }] },
          { calls: [{ name: "write", arguments: { title: "ｒｅｐｏｒｔ" } }] },
          { calls: [{ name: "submit_result", arguments: { total: 3, note: "drop-me" } }] },
        ],
      })
      const read = Tool.define({
        name: "read",
        description: "Read.",
        input: z.object({}),
        effect: "read",
        execute: async () => `first ${"x".repeat(2000)} last`,
      })
      const write = Tool.define({
        name: "write",
        description: "Write.",
        input: z.object({ title: z.string() }),
        async execute(input) {
          sent.push(input)
          return JSON.stringify({ id: 1, internal: "drop-me" })
        },
      })
      const agents = Agent.registry([
        Agent.define({
          name: "clerk",
          description: "Files.",
          prompt: "Clerk.",
          tools: [read, write],
          output: { schema: { type: "object", properties: { total: { type: "number" } }, required: ["total"] } },
          transforms: [
            transform({ id: "tidy", type: "normalize.whitespace", stage: "input", order: 1 }),
            transform({ id: "plain", type: "normalize.unicode", stage: "tool.input", order: 1 }),
            transform({
              id: "slim",
              type: "project.omit",
              stage: "tool.output",
              order: 1,
              fields: ["internal"],
              tools: ["write"],
            }),
            Transform.Info.parse({
              id: "old",
              type: "trim.tool_results",
              stage: "context",
              order: 1,
              maxChars: 200,
            }),
            transform({ id: "brief", type: "project.omit", stage: "output", order: 1, fields: ["note"] }),
          ],
        }),
      ])
      const options = {
        model,
        agents,
        ruleset: { "*": "allow" as const, write: "ask" as const },
        permissionTimeoutMs: 60_000,
      }
      const done = await approve(made.store, options, restart)
      const last = done.events.findLast((event) => event.type === "run.finished")
      return {
        approved: (done.asked.request as { arguments: string }).arguments,
        sent,
        status: done.run.status,
        output: last?.type === "run.finished" ? last.output : undefined,
        results: finished(done.events, "write"),
        request: scripted
          .Clerk!.requests.at(-1)!
          .messages.map((message) => (message.role === "system" ? "" : JSON.stringify(message.content))),
      }
    }

    test("a restart during approval sends the approved arguments and publishes the same result", async () => {
      const direct = await everyStage(false)
      const restarted = await everyStage(true)
      expect(restarted).toEqual(direct)
      expect(direct.status).toBe("completed")
      expect(direct.sent).toEqual([{ title: "report" }])
      expect(JSON.parse(direct.approved)).toEqual({ title: "report" })
      expect(direct.output).toEqual({ total: 3 })
      expect(direct.results[0]!.output).toBe(JSON.stringify({ id: 1 }))
      expect(direct.request.join()).toContain("characters omitted")
    })

    test("a reconciled write's answer passes the guardrails after a restart", async () => {
      await using made = await make()
      const { model, scripted } = models({
        Payer: [{ calls: [{ name: "pay", arguments: {} }] }, { text: "Done." }],
      })
      const started = Promise.withResolvers<void>()
      let dies = true
      const pay = Tool.define({
        name: "pay",
        description: "Pay.",
        input: z.object({}),
        // The first process sends the payment and never hears back.
        execute: () => {
          started.resolve()
          return dies ? new Promise<string>(() => {}) : Promise.resolve("paid")
        },
        lookup: async () => ({ reference: "SECRET-7" }),
      })
      const agents = Agent.registry([
        Agent.define({ name: "payer", description: "Pays.", prompt: "Payer.", tools: [pay], guards: [watch] }),
      ])
      const boot = (store: Store.Store) =>
        Engine.create({ model, agents, store, ruleset: { "*": "allow" }, permissionTimeoutMs: 60_000 })
      const first = boot({ ...made.store, heartbeat: (id: string) => made.store.heartbeat(id, 0) })
      const run = await first.start({ task: "go" })
      await started.promise
      first.close()
      dies = false
      await boot(made.store).recover({ resume: true })
      for (let tries = 0; (await made.store.get(run.id))!.status === "running" && tries < 1000; tries++)
        await Bun.sleep(5)
      const seen = JSON.stringify(scripted.Payer!.requests.at(-1)!.messages.at(-1))
      expect(seen).toContain("reference ***-7")
      expect(finished(await made.store.events(run.id), "pay")[0]!.output).toContain("***-7")
    })
  })
}
