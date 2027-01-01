/** Regenerating or editing a turn branches the session: the source stays, and its writes are asked about again. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Input } from "../src/input"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { tmpDatabase, url } from "./lib/postgres"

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

function setup(store: Store.Store, script: ScriptedModel.Reply[]) {
  const sent: string[] = []
  const tool = Tool.define({
    name: "create_ticket",
    description: "Create one ticket.",
    input: z.object({ title: z.string() }),
    async execute({ title }) {
      sent.push(title)
      return "TICKET-1"
    },
  })
  const scripted = ScriptedModel.create(script)
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: [tool] })]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
  })
  const asked: Event.Info[] = []
  engine.subscribeAll((event) => {
    if (event.type !== "permission.asked") return
    asked.push(event as Event.Info)
    void engine.permission.reply(event.request.id, "reject")
  })
  return { engine, scripted, sent, asked }
}

const ticket = { calls: [{ name: "create_ticket", arguments: { title: "broken" } }] }

for (const [name, open] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`session branches (${name})`, () => {
    test("a branch keeps the earlier turns and leaves the source as it was", async () => {
      await using data = await open()
      const ctx = setup(data.store, [{ text: "one" }, { text: "two" }, { text: "other two" }])
      const session = await ctx.engine.createSession({}, "user_a")
      const first = await ctx.engine.run({ task: "first", sessionID: session.id })
      const second = await ctx.engine.run({ task: "second", sessionID: session.id })

      const branch = await ctx.engine.branchSession(session.id, second.runID, "user_a")
      expect(branch.session.branchedFrom).toEqual({
        sessionID: session.id,
        runID: second.runID,
        inheritedRunIDs: [first.runID],
      })
      const again = await ctx.engine.run({ task: "second, edited", sessionID: branch.session.id })

      expect(ctx.scripted.requests[2]!.messages.slice(1).map((message) => message.content)).toEqual([
        "first",
        "one",
        "second, edited",
      ])
      expect((await ctx.engine.sessionRuns(session.id)).map((run) => run.id)).toEqual([first.runID, second.runID])
      expect((await ctx.engine.getSession(session.id))!.lastRunID).toBe(second.runID)
      expect((await ctx.engine.getSession(branch.session.id))!.branchedFrom).toEqual(branch.session.branchedFrom)

      // An inherited turn, and the branch's own, can be branched again.
      const nested = await ctx.engine.branchSession(branch.session.id, again.runID)
      expect(nested.session.branchedFrom!.inheritedRunIDs).toEqual([first.runID])
      await expect(ctx.engine.branchSession(session.id, again.runID)).rejects.toThrow(Engine.UnknownError)
    })

    test("a write the replaced turns made is asked about before the branch repeats it", async () => {
      await using data = await open()
      const ctx = setup(data.store, [ticket, { text: "done" }, ticket, { text: "not repeated" }, ticket, { text: "-" }])
      const session = await ctx.engine.createSession()
      const first = await ctx.engine.run({ task: "file it", sessionID: session.id })
      expect(ctx.sent).toEqual(["broken"])
      expect(ctx.asked).toEqual([])

      const branch = await ctx.engine.branchSession(session.id, first.runID)
      await ctx.engine.run({ task: "file it", sessionID: branch.session.id })
      expect(ctx.asked).toHaveLength(1)
      expect(ctx.sent).toEqual(["broken"])

      // The branch keeps asking on later turns.
      await ctx.engine.run({ task: "file it now", sessionID: branch.session.id })
      expect(ctx.asked).toHaveLength(2)
      expect(ctx.sent).toEqual(["broken"])
    })
  })
}

test("unrender gives back the text a task was rendered from", () => {
  const inputs = { region: "EU" }
  expect(Input.unrender(Input.render("Report", inputs), inputs)).toBe("Report")
  expect(Input.unrender(Input.render(undefined, inputs), inputs)).toBeUndefined()
  expect(Input.unrender("Report", undefined)).toBe("Report")
})
