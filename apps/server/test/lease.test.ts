import { expect, test } from "bun:test"

import { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"

import { Lease } from "../src/lease"

test("the lease stays alive without a recovery sweep, and lapses once it is stopped", async () => {
  const store = Store.memory()
  const leaseMs = 300
  const engine = Engine.create({
    model: ScriptedModel.create([]).model,
    agents: Agent.registry([Agent.define({ name: "a", description: "d", prompt: "p", tools: [] })]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    owner: "proc_me",
    leaseMs,
  })
  await store.create({ id: "run_mine", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_me" })
  const stop = Lease.keep(engine, leaseMs)
  // Three leases pass with nobody calling recover.
  await Bun.sleep(leaseMs * 3)
  expect(await store.orphans(Date.now() - leaseMs)).toEqual([])
  stop()
  await Bun.sleep(leaseMs * 1.5)
  expect(await store.orphans(Date.now() - leaseMs)).toEqual([{ runID: "run_mine", owner: "proc_me" }])
})
