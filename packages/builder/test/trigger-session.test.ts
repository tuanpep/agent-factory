import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Trigger } from "@xone/contracts/trigger"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { TriggerStore } from "../src/trigger-store"
import { adminActor } from "./lib/native"

const runAs = adminActor.id

/** A model whose answers wait while the gate is shut, so a run stays running for as long as a test needs. */
function gated() {
  let open = Promise.withResolvers<void>()
  open.resolve()
  const seen: string[] = []
  const model: Model.Info = {
    id: "gated",
    async generate(request) {
      seen.push(JSON.stringify(request.messages))
      await open.promise
      return {
        message: { role: "assistant", content: "Secret answer." },
        finishReason: "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  return {
    model,
    seen,
    shut: () => void (open = Promise.withResolvers<void>()),
    open: () => open.resolve(),
  }
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-trigger-session-"))
  const config = await Config.load({ directory })
  const runs = Store.memory()
  const gate = gated()
  const disabled = new Set<string>()
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs,
    triggers: TriggerStore.memory(),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: gate.model,
    activeUser: async (userID) => (disabled.has(userID) ? undefined : { role: "admin" as const }),
  })
  const agent = async (name: string) => {
    const saved = await builder.agents.create(AgentSpec.Input.parse({ name }), adminActor)
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    return saved.spec.id
  }
  const agentID = await agent("assistant")
  const session = await builder.engine.createSession({ agentID }, runAs)
  const create = async (input: Record<string, unknown>) => {
    const saved = await builder.triggers.create(
      agentID,
      { kind: "webhook", taskTemplate: "Ping from the hook", runAs, ...input } as Trigger.CreateInput,
      adminActor,
    )
    if (!saved || !("trigger" in saved)) throw new Error(JSON.stringify(saved))
    return saved
  }
  const continuing = (whenBusy: "skip" | "queue", sessionID: string = session.id) => ({
    session: { mode: "continue" as const, sessionID, whenBusy },
  })
  const deliver = (saved: { trigger: Trigger.Info; secret?: string }, requestID?: string) =>
    builder.triggers.webhook(saved.trigger.id, saved.secret!, {}, requestID === undefined ? {} : { requestID })
  const finished = async (runID: string) => {
    while ((await runs.get(runID))!.status === "running") await Bun.sleep(5)
    return (await runs.get(runID))!
  }
  const history = async (runID: string) => JSON.stringify(await runs.messages(runID))
  return {
    builder,
    runs,
    gate,
    disabled,
    agent,
    agentID,
    session,
    create,
    continuing,
    deliver,
    finished,
    history,
    async [Symbol.asyncDispose]() {
      gate.open()
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function started(outcome: Builder.WebhookOutcome) {
  if (!("run" in outcome)) throw new Error(JSON.stringify(outcome))
  return outcome
}

const count = (text: string, part: string) => text.split(part).length - 1

describe("triggers that continue a session", () => {
  test("a webhook continues the session, once per request ID, and answers with a receipt only", async () => {
    await using ctx = await setup()
    const saved = await ctx.create(ctx.continuing("skip"))

    expect(await ctx.deliver(saved)).toMatchObject({
      error: "bad_request",
      message: expect.stringContaining("request ID"),
    })

    const first = started(await ctx.deliver(saved, "delivery-1"))
    expect(first.run).toMatchObject({ sessionID: ctx.session.id, task: "", answer: null })
    const stored = await ctx.finished(first.run.id)
    expect(stored).toMatchObject({ userID: runAs, origin: { kind: "webhook", triggerID: saved.trigger.id } })
    expect((await ctx.runs.getSession(ctx.session.id))?.tainted).toBe(true)

    const again = started(await ctx.deliver(saved, "delivery-1"))
    expect(again).toMatchObject({ replayed: true, run: { id: first.run.id, task: "", answer: null } })
    expect(await ctx.runs.runs(ctx.session.id)).toHaveLength(1)

    const second = started(await ctx.deliver(saved, "delivery-2"))
    await ctx.finished(second.run.id)
    expect(await ctx.runs.runs(ctx.session.id)).toHaveLength(2)
    expect(count(await ctx.history(second.run.id), "Ping from the hook")).toBe(2)
  })

  test("skip drops a firing while the session is busy and stores nothing for it", async () => {
    await using ctx = await setup()
    const saved = await ctx.create(ctx.continuing("skip"))
    ctx.gate.shut()
    const first = started(await ctx.deliver(saved, "delivery-1"))
    expect(await ctx.deliver(saved, "delivery-2")).toMatchObject({ error: "conflict" })
    ctx.gate.open()
    await ctx.finished(first.run.id)
    const retried = started(await ctx.deliver(saved, "delivery-2"))
    expect(retried.run.id).not.toBe(first.run.id)
  })

  test("queue adds the message to the running run once, however often it is delivered", async () => {
    await using ctx = await setup()
    const saved = await ctx.create({ ...ctx.continuing("queue"), maxConcurrentRuns: 1 })
    ctx.gate.shut()
    const running = await ctx.builder.engine.start({
      sessionID: ctx.session.id,
      task: "A person asks",
      userID: runAs,
    })
    const joined = started(await ctx.deliver(saved, "delivery-1"))
    expect(joined.run).toMatchObject({ id: running.id, task: "" })
    expect(started(await ctx.deliver(saved, "delivery-1"))).toMatchObject({ replayed: true })
    ctx.gate.open()
    await ctx.finished(running.id)
    expect(await ctx.runs.runs(ctx.session.id)).toHaveLength(1)
    expect(count(await ctx.history(running.id), "Ping from the hook")).toBe(1)
  })

  test("two firings at once on one session never create two running runs", async () => {
    await using ctx = await setup()
    const hook = await ctx.create(ctx.continuing("queue"))
    await ctx.create({ kind: "cron", schedule: "* * * * *", taskTemplate: "Tick", ...ctx.continuing("queue") })
    ctx.gate.shut()
    const [outcome, due] = await Promise.all([
      ctx.deliver(hook, "delivery-1"),
      ctx.builder.triggers.runDue(new Date(Date.now() + 120_000)),
    ])
    expect(due.failed).toEqual([])
    expect(due.started).toEqual([started(outcome).run.id])
    expect(await ctx.runs.runs(ctx.session.id)).toHaveLength(1)
  })

  test("a cron trigger reports a busy session as skipped", async () => {
    await using ctx = await setup()
    await ctx.create({ kind: "cron", schedule: "* * * * *", taskTemplate: "Tick", ...ctx.continuing("skip") })
    ctx.gate.shut()
    await ctx.builder.engine.start({ sessionID: ctx.session.id, task: "A person asks", userID: runAs })
    const due = await ctx.builder.triggers.runDue(new Date(Date.now() + 120_000))
    expect(due).toMatchObject({ started: [], failed: [{ message: expect.stringContaining("Skipped") }] })
  })

  test("a message never joins a run of another user", async () => {
    await using ctx = await setup()
    const saved = await ctx.create(ctx.continuing("queue"))
    ctx.gate.shut()
    const theirs = await ctx.builder.engine.start({
      sessionID: ctx.session.id,
      task: "An admin asks",
      userID: Id.create("user"),
    })
    expect(await ctx.deliver(saved, "delivery-1")).toMatchObject({ error: "conflict" })
    ctx.gate.open()
    await ctx.finished(theirs.id)
    expect(await ctx.history(theirs.id)).not.toContain("Ping from the hook")
  })

  test("the session's version pin holds when a newer version is published", async () => {
    await using ctx = await setup()
    const saved = await ctx.create(ctx.continuing("skip"))
    const changed = await ctx.builder.agents.update(
      ctx.agentID,
      AgentSpec.Input.parse({ name: "assistant", prompt: "A newer prompt" }),
      adminActor,
    )
    expect(changed && "spec" in changed).toBe(true)
    const newer = await ctx.builder.engine.createSession({ agentID: ctx.agentID }, runAs)
    expect(newer.agentVersion).toBeGreaterThan(ctx.session.agentVersion!)
    const run = await ctx.finished(started(await ctx.deliver(saved, "delivery-1")).run.id)
    expect(run.snapshot?.target).toMatchObject({ kind: "version", version: ctx.session.agentVersion })
  })

  test("a trigger is refused at save and on every firing once its user cannot continue the session", async () => {
    await using ctx = await setup()
    const theirs = await ctx.builder.engine.createSession({ agentID: ctx.agentID }, Id.create("user"))
    const elsewhere = await ctx.builder.engine.createSession({ agentID: await ctx.agent("other") }, runAs)
    for (const sessionID of [theirs.id, elsewhere.id, Id.create("session")])
      expect(
        await ctx.builder.triggers.create(
          ctx.agentID,
          { kind: "webhook", taskTemplate: "Ping", runAs, ...ctx.continuing("skip", sessionID) },
          adminActor,
        ),
      ).toMatchObject({ errors: [{ path: ["session", "sessionID"] }] })

    const saved = await ctx.create(ctx.continuing("skip"))
    await ctx.create({ kind: "cron", schedule: "* * * * *", taskTemplate: "Tick", ...ctx.continuing("skip") })
    ctx.disabled.add(runAs)
    expect(await ctx.deliver(saved, "delivery-1")).toEqual({
      error: "bad_request",
      message: "This trigger can no longer continue its session",
    })
    const due = await ctx.builder.triggers.runDue(new Date(Date.now() + 120_000))
    expect(due.started).toEqual([])
    expect(due.failed).toHaveLength(1)
    ctx.disabled.delete(runAs)

    await ctx.runs.deleteSession(ctx.session.id)
    expect(await ctx.deliver(saved, "delivery-2")).toMatchObject({ error: "bad_request" })
    expect(await ctx.runs.list()).toEqual([])
  })

  test("a trigger with inputs can only skip, and an unset busy rule means skip", () => {
    const base = { kind: "webhook", runAs, inputs: { region: "eu" } }
    const session = { mode: "continue", sessionID: Id.create("session") }
    expect(Trigger.Input.safeParse({ ...base, session: { ...session, whenBusy: "queue" } }).success).toBe(false)
    expect(Trigger.Input.parse({ ...base, session }).session).toMatchObject({ whenBusy: "skip" })
    expect(Trigger.Input.parse(base).session).toBeUndefined()
  })
})
