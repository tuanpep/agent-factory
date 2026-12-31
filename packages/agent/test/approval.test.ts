import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import type { Permission as PermissionContract } from "@xone/contracts/permission"

import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

type Asked = PermissionContract.Request
type Edit = { arguments: string } | undefined

/**
 * Runs one `pay` call. `answer` replies to each approval, and may change what the tool or the run's authority say
 * before the call is sent.
 */
async function run(input: {
  answer: (request: Asked, count: number) => { reply?: PermissionContract.Reply; edit?: object } | void
  arguments?: object
  ruleset?: PermissionContract.Ruleset
  authority?: Loop.Options["authority"]
  connections?: Tool.Info["connections"]
  secrets?: string[]
  resume?: Loop.Checkpoint
}) {
  const sent: unknown[] = []
  const events: Event.Input[] = []
  const checkpoints: Loop.Checkpoint[] = []
  const asked: Asked[] = []
  const pay = Tool.define({
    name: "pay",
    description: "Pay an amount.",
    input: z.object({ amount: z.number(), note: z.string() }),
    effect: "unsafe",
    async execute(value) {
      sent.push(value)
      return "Paid."
    },
  })
  const tools = Tool.registry([{ ...pay, ...(input.connections ? { connections: input.connections } : {}) }])
  const gate: Permission.Gate = Permission.create({
    ruleset: input.ruleset ?? { pay: "ask" },
    timeoutMs: 1000,
    publish: (_, event) => {
      events.push(event)
      if (event.type !== "permission.asked") return
      asked.push(event.request)
      const answer = input.answer(event.request, asked.length)
      const edit: Edit = answer?.edit && { arguments: JSON.stringify(answer.edit) }
      gate.reply(event.request.id, answer?.reply ?? "once", undefined, undefined, edit)
    },
  })
  const calls = [{ name: "pay", arguments: input.arguments ?? { amount: 42, note: "lunch" } }]
  const result = await Loop.execute({
    runID: "run_1",
    agent: "payer",
    task: "pay",
    tools,
    permission: gate,
    maxSteps: 3,
    model: ScriptedModel.create([...(input.resume ? [] : [{ calls }]), { text: "Done." }]).model,
    ...(input.authority ? { authority: input.authority } : {}),
    ...(input.secrets ? { knownSecrets: () => input.secrets! } : {}),
    ...(input.resume ? { resume: input.resume } : {}),
    checkpoint: (snapshot) => void checkpoints.push(snapshot),
    publish: (event) => void events.push(event),
  })
  const finished = events.filter(
    (event): event is Extract<Event.Input, { type: "tool.finished" }> => event.type === "tool.finished",
  )
  return { result, sent, events, asked, checkpoints, finished, gate }
}

describe("an edited call after a crash", () => {
  test("asks about the edited arguments, not the model's, and sends only those", async () => {
    const first = await run({
      answer: (_, count) => (count === 1 ? { edit: { amount: 43, note: "lunch" } } : {}),
    })
    expect(first.sent).toEqual([{ amount: 43, note: "lunch" }])
    // The checkpoint taken just before the call went out.
    const crashed = first.checkpoints.find((checkpoint) => checkpoint.started?.length)!
    expect(JSON.parse(crashed.started![0]!.arguments!)).toEqual({ amount: 43, note: "lunch" })

    const resumed = await run({ answer: () => {}, resume: crashed })
    expect(resumed.asked.map((request) => JSON.parse(request.arguments))).toEqual([{ amount: 43, note: "lunch" }])
    expect(resumed.sent).toEqual([{ amount: 43, note: "lunch" }])
  })
})

describe("right before a call is sent", () => {
  test("rules that now ask stop a call nobody was asked about", async () => {
    let checks = 0
    const outcome = await run({
      answer: () => {},
      ruleset: { pay: "allow" },
      // The first read is the step that starts; the call is allowed, then the rules ask before it is sent.
      authority: async () => ({ ruleset: { pay: ++checks > 2 ? "ask" : "allow" } }),
    })
    expect(outcome.asked).toEqual([])
    expect(outcome.sent).toEqual([])
    expect(outcome.finished[0]).toMatchObject({ approval: "denied", notRun: "denied" })
  })

  test("a connection replaced since the approval stops the call", async () => {
    let connectionID = "con_first"
    const outcome = await run({
      connections: async () => [
        { toolboxID: "tbx_1", authSchemeID: "auth", connectionID, scope: "shared", state: "connected" },
      ],
      answer: () => {
        connectionID = "con_second"
      },
    })
    expect(outcome.asked[0]!.connections).toEqual([
      { toolboxID: "tbx_1", authSchemeID: "auth", connectionID: "con_first", scope: "shared" },
    ])
    expect(outcome.sent).toEqual([])
    expect(outcome.finished[0]).toMatchObject({ notRun: "denied", isError: true })
  })
})

describe("the edited call", () => {
  const note = "token synthetic-secret-value"
  const secrets = ["synthetic-secret-value"]

  test("is refused when a hidden value was partly changed", async () => {
    const outcome = await run({
      arguments: { amount: 42, note },
      secrets,
      answer: () => ({ edit: { amount: 42, note: "other token ***" } }),
    })
    expect(outcome.sent).toEqual([])
    expect(outcome.finished[0]).toMatchObject({ notRun: "invalid", output: expect.stringContaining("hidden value") })
  })

  test("can be allowed `always`, which then covers its resources", async () => {
    const outcome = await run({
      answer: (_, count) => (count === 1 ? { edit: { amount: 43, note: "lunch" } } : { reply: "always" }),
    })
    expect(outcome.sent).toEqual([{ amount: 43, note: "lunch" }])
    expect(outcome.asked.map((request) => request.attempt)).toEqual([1, 2])
  })
})
