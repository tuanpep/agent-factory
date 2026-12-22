import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Model } from "../src/model"
import { FallbackModel } from "../src/model/fallback"
import { RetryModel } from "../src/model/retry"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"

const user: Model.Message[] = [{ role: "user", content: "hi" }]
const noWait = { attempts: 1, baseMs: 1, maxMs: 1, sleep: async () => {}, random: () => 0.5 }

function named(scripted: ReturnType<typeof ScriptedModel.create>, id: string): Model.Info {
  return { ...scripted.model, id }
}

describe("FallbackModel", () => {
  test("switches only after the retrying layer gives up", async () => {
    const primary = ScriptedModel.create([{ error: new Model.Error("rate_limit", "slow", 429) }, { text: "second" }])
    const backup = ScriptedModel.create([{ text: "backup" }])
    const switched: Model.Switch[] = []
    const retried = FallbackModel.wrap(RetryModel.wrap(named(primary, "primary"), noWait), [
      RetryModel.wrap(named(backup, "backup"), noWait),
    ])
    const response = await retried.generate({ messages: user, onSwitch: (event) => switched.push(event) })
    expect(response.message.content).toBe("second")
    expect(response.model).toBe("primary")
    expect(switched).toEqual([])
    expect(backup.requests).toHaveLength(0)
  })

  test("switches in order and records the answering model", async () => {
    const primary = ScriptedModel.create([{ error: new Model.Error("network", "offline") }])
    const first = ScriptedModel.create([{ error: new Model.Error("provider", "boom", 503) }])
    const second = ScriptedModel.create([{ text: "third time" }])
    const switched: Model.Switch[] = []
    const model = FallbackModel.wrap(named(primary, "primary"), [named(first, "first"), named(second, "second")])
    const response = await model.generate({ messages: user, onSwitch: (event) => switched.push(event) })
    expect(response.message.content).toBe("third time")
    expect(response.model).toBe("second")
    expect(switched).toEqual([
      { from: "primary", to: "first", reason: "network" },
      { from: "first", to: "second", reason: "provider" },
    ])
  })

  test.each([
    [new Model.Error("auth", "no key", 401), true],
    [new Model.Error("rate_limit", "slow", 429), true],
    [new Model.Error("network", "offline"), true],
    [new Model.Error("provider", "boom", 502), true],
    [new Model.Error("bad_request", "bad", 400), false],
    [new Model.Error("aborted", "stop"), false],
  ])("switches for %p: %p", async (error, switches) => {
    const primary = ScriptedModel.create([{ error }])
    const backup = ScriptedModel.create([{ text: "backup" }])
    const switched: Model.Switch[] = []
    const model = FallbackModel.wrap(named(primary, "primary"), [named(backup, "backup")])
    const result = await model
      .generate({ messages: user, onSwitch: (event) => switched.push(event) })
      .catch((cause: unknown) => cause)
    if (switches) {
      expect((result as Model.Response).message.content).toBe("backup")
      expect(switched).toEqual([{ from: "primary", to: "backup", reason: error.reason }])
    } else {
      expect(result).toBe(error)
      expect(switched).toEqual([])
      expect(backup.requests).toHaveLength(0)
    }
  })

  test("rethrows the last failure when every model fails", async () => {
    const last = new Model.Error("rate_limit", "still limited", 429)
    const primary = ScriptedModel.create([{ error: new Model.Error("network", "offline") }])
    const backup = ScriptedModel.create([{ error: last }])
    const model = FallbackModel.wrap(named(primary, "primary"), [named(backup, "backup")])
    expect(await model.generate({ messages: user }).catch((cause: unknown) => cause)).toBe(last)
  })

  test("returns the model itself when there is nothing to fall back to", () => {
    const scripted = ScriptedModel.create([{ text: "ok" }])
    expect(FallbackModel.wrap(scripted.model, [])).toBe(scripted.model)
  })
})

describe("FallbackModel.stream", () => {
  test("switches before the first delta", async () => {
    const primary = ScriptedModel.create([{ error: new Model.Error("rate_limit", "slow", 429) }])
    const backup = ScriptedModel.create([{ text: "backup text" }])
    const deltas: string[] = []
    const switched: Model.Switch[] = []
    const model = FallbackModel.wrap(named(primary, "primary"), [named(backup, "backup")])
    const response = await model.stream!({ messages: user, onSwitch: (event) => switched.push(event) }, (delta) =>
      deltas.push(delta),
    )
    expect(deltas.join("")).toBe("backup text")
    expect(response.model).toBe("backup")
    expect(switched).toEqual([{ from: "primary", to: "backup", reason: "rate_limit" }])
  })

  test("never switches after a delta", async () => {
    const failure = new Model.Error("network", "down")
    const flaky: Model.Info = {
      id: "flaky",
      generate: async () => {
        throw failure
      },
      async stream(_request, onDelta) {
        onDelta("partial")
        throw failure
      },
    }
    const backup = ScriptedModel.create([{ text: "backup" }])
    const switched: Model.Switch[] = []
    const deltas: string[] = []
    const model = FallbackModel.wrap(flaky, [named(backup, "backup")])
    const error = await model.stream!({ messages: user, onSwitch: (event) => switched.push(event) }, (delta) =>
      deltas.push(delta),
    ).catch((cause: unknown) => cause)
    expect(error).toBe(failure)
    expect(deltas).toEqual(["partial"])
    expect(switched).toEqual([])
    expect(backup.requests).toHaveLength(0)
  })
})

describe("Loop with fallbacks", () => {
  test("publishes model.switched and records the answering model on step.finished", async () => {
    const primary = ScriptedModel.create([{ error: new Model.Error("rate_limit", "slow", 429) }])
    const backup = ScriptedModel.create([{ text: "from backup" }])
    const model = FallbackModel.wrap(named(primary, "primary"), [named(backup, "backup")])
    const engine = Engine.create({
      model,
      agents: Agent.registry([Agent.define({ name: "test", description: "test", prompt: "test", tools: [] })]),
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1_000,
    })
    const events: Event.Info[] = []
    engine.subscribeAll((event) => {
      if ("seq" in event) events.push(event)
    })
    const result = await engine.run({ task: "answer" })
    expect(result.answer).toBe("from backup")
    expect(events.find((event) => event.type === "model.switched")).toMatchObject({
      step: 1,
      from: "primary",
      to: "backup",
      reason: "rate_limit",
    })
    const finished = events.flatMap((event) => (event.type === "step.finished" ? [event] : []))
    expect(finished.map((event) => event.model)).toEqual(["backup"])
    expect(events.find((event) => event.type === "run.started")).toMatchObject({ model: "primary" })
  })
})
