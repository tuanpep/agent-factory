/**
 * AGE-10: one run reads the same live, after a reconnect and after a reload. Real server, scripted model, real
 * `Client`, folded by the `RunTimeline` both sites use. It does not render either site: their component tests replay
 * the recordings this file keeps in `packages/ui/src/testing/runs.json`, and this file fails when a fresh run no
 * longer reads like its recording. Record them again with `XONE_RECORD_RUNS=1 bun test run-timeline`, then format the
 * JSON with Prettier from `packages/ui`.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Artifact } from "@xone/contracts/artifact"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"
import type { Run } from "@xone/contracts/run"
import { RunTimeline } from "@xone/contracts/run-timeline"
import { Toolbox } from "@xone/contracts/toolbox"

import recordings from "../../../packages/ui/src/testing/runs.json"
import { Server } from "../src/server"
import { adminSession, tokenFor, userSession } from "./lib/client"
import { ExpenseReview } from "./lib/expense-review"

const { turns, TICKET_TOOL } = ExpenseReview
const FIXTURES = path.join(import.meta.dir, "../../../packages/ui/src/testing/runs.json")
const recording = Boolean(process.env.XONE_RECORD_RUNS)

interface Recording {
  run: Run.Info
  events: Event.Streamed[]
  artifacts: Artifact.Info[]
}
const fresh: Record<string, Recording> = {}

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})
afterAll(async () => {
  if (recording) await Bun.write(FIXTURES, JSON.stringify(fresh, null, 2) + "\n")
})

type Stop = (event: Event.Info) => boolean

/** Follows from `view.lastSeq`, folding as a site does, until the run ends or `until` matches. */
async function follow(
  client: Client.Client,
  view: RunTimeline.Info,
  options: { until?: Stop; reply?: Permission.Reply; approver?: Client.Client; on?: (event: Event.Info) => void } = {},
) {
  let current = view
  const streamed: Event.Streamed[] = []
  const replies: Promise<unknown>[] = []
  const controller = new AbortController()
  await client.run
    .events(view.runID, {
      after: view.lastSeq,
      signal: controller.signal,
      onEvent(event) {
        if (controller.signal.aborted) return
        streamed.push(event)
        current = RunTimeline.apply(current, event)
        if (!("seq" in event)) return
        if (event.type === "permission.asked" && options.reply)
          replies.push((options.approver ?? client).permission.reply(event.request.id, options.reply))
        options.on?.(event)
        if (options.until?.(event)) controller.abort()
      },
    })
    .catch((cause: unknown) => {
      if (!controller.signal.aborted) throw cause
    })
  await Promise.all(replies)
  return { view: current, streamed }
}

async function reload(client: Client.Client, runID: string) {
  const run = await client.run.get(runID)
  const events: Event.Info[] = []
  await client.run.events(runID, { onEvent: (event) => "seq" in event && events.push(event) })
  return { run, events, view: RunTimeline.fold(run, events), artifacts: await client.run.artifacts(runID) }
}

/** Everything a person reads about a run, without IDs, times or durations, which differ between runs. */
function reads(view: RunTimeline.Info, artifacts: readonly Artifact.Info[]) {
  return {
    status: view.status,
    stopReason: view.stopReason,
    waiting: RunTimeline.waiting(view),
    answer: RunTimeline.answerText(view),
    error: view.error,
    output: view.output,
    warnings: view.warnings,
    sources: view.citations?.map((citation) => citation.documentName),
    timeline: RunTimeline.steps(view).map((item) =>
      item.kind === "tool"
        ? `${item.tool}: ${RunTimeline.effect(item, view.status !== "running")}`
        : item.kind === "thought"
          ? `thought: ${item.text}`
          : item.kind,
    ),
    problems: RunTimeline.problems(view).map((found) => `${found.tool}: ${found.problem}`),
    files: artifacts.map((file) => file.filename),
  }
}

/** Run fields the API reports that the view must agree with. */
function api(run: Run.Info | RunTimeline.Info) {
  const { status, stopReason, output, warnings, citations, steps, toolCalls, toolErrors, usage } = run
  return { status, stopReason, output, warnings, citations, steps, toolCalls, toolErrors, usage }
}

/** Without what a recording has no use for: who ran it and which exact configuration. */
function scrub(run: Run.Info, events: Event.Streamed[], artifacts: Artifact.Info[]): Recording {
  const { userID: _user, pins: _pins, parts: _parts, snapshot: _snapshot, ...rest } = run
  return {
    run: rest,
    events: events.map((event) => {
      if (event.type === "permission.replied") {
        const { repliedBy: _repliedBy, ...kept } = event
        return kept
      }
      if (event.type === "permission.asked") {
        const { pin: _pin, connections: _connections, ...request } = event.request
        return { ...event, request }
      }
      if (event.type !== "tool.finished" && event.type !== "tool.called") return event
      const { pin: _pin, ...kept } = event
      return kept
    }),
    artifacts,
  }
}

/**
 * The three ways a site reaches one finished run, which must agree with each other, with the API and with the stored
 * recording. `live` is the view that watched it happen and `streamed` what it was sent.
 */
async function check(
  name: string,
  client: Client.Client,
  start: Run.Info,
  live: { view: RunTimeline.Info; streamed: Event.Streamed[] },
) {
  const stored = await reload(client, start.id)
  const half = Math.ceil(stored.events.length / 2)
  const dropped = await follow(client, RunTimeline.fromInfo(start), { until: (event) => event.seq >= half })
  const resumed = await follow(client, dropped.view)
  // A replay that overlaps changes nothing, so no text or step appears twice.
  expect(stored.events.reduce<RunTimeline.Info>(RunTimeline.apply, resumed.view)).toEqual(resumed.view)

  const said = reads(stored.view, stored.artifacts)
  expect(reads(live.view, stored.artifacts)).toEqual(said)
  expect(reads(resumed.view, stored.artifacts)).toEqual(said)
  for (const view of [live.view, resumed.view, stored.view]) {
    expect(api(view)).toEqual(api(stored.run))
    expect(view.typing).toBeNull()
    expect(view.lastSeq).toBe(stored.events.at(-1)!.seq)
  }
  // The recorded answer is the only one; a failed run shows its error instead.
  expect(said.answer).toBe(stored.run.output === undefined && said.error === null ? stored.run.answer : said.answer)

  fresh[name] = scrub(stored.run, live.streamed, stored.artifacts)
  if (!recording) {
    const kept = (recordings as unknown as Record<string, Recording>)[name]!
    expect(reads(RunTimeline.fold(kept.run, kept.events), kept.artifacts)).toEqual(said)
  }
  return { ...said, run: stored.run }
}

/** Starts an expense review and watches it, answering approvals with `reply`. */
async function review(
  script: ScriptedModel.Reply[],
  options: {
    reply?: Permission.Reply
    hold?: boolean
    until?: Stop
    act?: (ctx: ExpenseReview.Scenario, runID: string, event: Event.Info) => void
  } = {},
) {
  const ctx = await ExpenseReview.start(script)
  cleanup.push(ctx.close)
  if (options.hold) ctx.tickets.hold()
  const run = await ctx.launch()
  const live = await follow(ctx.requester.client, RunTimeline.fromInfo(run), {
    reply: options.reply,
    approver: ctx.reviewer,
    until: options.until,
    on: (event) => options.act?.(ctx, run.id, event),
  })
  return { ctx, run, live }
}

async function scenario(name: string, script: ScriptedModel.Reply[], options: Parameters<typeof review>[1] = {}) {
  const { ctx, run, live } = await review(script, options)
  return check(name, ctx.requester.client, run, live)
}

describe("one run reads the same live, after a reconnect and after a reload", () => {
  test("success", async () => {
    const said = await scenario(
      "success",
      [...turns.lookup(), turns.cite(), turns.report(), turns.ticket(), turns.submit()],
      { reply: "once" },
    )
    expect(said).toMatchObject({
      status: "completed",
      answer: "The claim needs review.",
      output: ExpenseReview.RESULT,
      sources: ["expense-policy.txt"],
      files: [ExpenseReview.REPORT],
      problems: [],
    })
    expect(said.timeline).toContain(`${TICKET_TOOL}: confirmed`)
  })

  test("a malformed result", async () => {
    const said = await scenario("invalidResult", [turns.say('{"amount":42,'), turns.say('{"amount":42,')])
    expect(said).toMatchObject({ status: "failed", answer: null, output: undefined, files: [] })
    expect(said.error).toContain("submit_result")
  })

  test("a missing required file", async () => {
    const said = await scenario("missingFile", [turns.ticket(), turns.submit(), turns.say("No report.")], {
      reply: "once",
    })
    expect(said).toMatchObject({
      status: "completed",
      output: ExpenseReview.RESULT,
      warnings: [`Required output file '${ExpenseReview.REPORT}' is missing.`],
      files: [],
    })
  })

  test("a refusal", async () => {
    const said = await scenario("refusal", [{ refusal: "I cannot approve a claim without a receipt." }])
    expect(said).toMatchObject({ status: "failed", stopReason: "refusal", output: undefined, files: [] })
  })

  test("cancellation while a call waits for approval", async () => {
    const script: ScriptedModel.Reply[] = [
      {
        calls: [
          { name: TICKET_TOOL, arguments: { amount: 42 } },
          { name: "limits_get_limit", arguments: { category: "supplies" } },
        ],
      },
    ]
    const said = await scenario("cancelled", script, {
      act: (ctx, runID, event) => {
        if (event.type === "permission.asked") void ctx.requester.client.run.cancel(runID)
      },
    })
    expect(said).toMatchObject({ status: "aborted", stopReason: "cancelled" })
    expect(said.problems).toEqual([`${TICKET_TOOL}: notRun`, "limits_get_limit: notRun"])
  })

  test("a denied ticket", async () => {
    const said = await scenario("deniedTicket", [turns.ticket(), turns.report(), turns.submit()], { reply: "reject" })
    expect(said).toMatchObject({ status: "completed", problems: [`${TICKET_TOOL}: declined`] })
    expect(said.timeline).toContain(`${TICKET_TOOL}: denied`)
  })

  test("a ticket write that timed out is unknown", async () => {
    const said = await scenario("lostResponse", [turns.ticket(), turns.report(), turns.submit()], {
      reply: "once",
      hold: true,
    })
    expect(said.timeline).toContain(`${TICKET_TOOL}: unknown`)
    expect(said.problems).toEqual([`${TICKET_TOOL}: failed`])
  })

  test("a ticket write cancelled in flight is unknown", async () => {
    const said = await scenario("cancelledWrite", [turns.ticket()], {
      reply: "once",
      hold: true,
      act: (ctx, runID, event) => {
        if (event.type !== "permission.replied") return
        const cancel = async () => {
          while (ctx.tickets.writes.length === 0) await Bun.sleep(5)
          await ctx.requester.client.run.cancel(runID)
        }
        void cancel()
      },
    })
    expect(said).toMatchObject({ status: "aborted" })
    expect(said.timeline).toEqual([`${TICKET_TOOL}: unknown`])
  })

  test("an edited ticket waits for a new approval, which shows the edited amount", async () => {
    const { ctx, run, live } = await review([turns.ticket(), turns.report(), turns.submit()], {
      until: (event) => event.type === "permission.asked",
    })
    const pending = (view: RunTimeline.Info) => {
      const call = view.trace.find((item) => item.kind === "tool")
      if (call?.kind !== "tool" || call.permission?.state !== "pending") throw new Error("Nothing waits for approval")
      return call.permission.request
    }
    await ctx.reviewer.permission.reply(pending(live.view).id, "once", undefined, undefined, {
      arguments: '{"amount":43}',
    })
    const asked = await follow(ctx.requester.client, live.view, {
      until: (event) => event.type === "permission.asked" || event.type === "permission.replied",
    })
    // The first reply approved nothing, so nothing says that it did.
    expect(asked.view.trace.find((item) => item.kind === "tool")).toMatchObject({ permission: null })
    const again = await follow(ctx.requester.client, asked.view, {
      until: (event) => event.type === "permission.asked",
    })
    expect(pending(again.view)).toMatchObject({ arguments: '{"amount":43}', attempt: 2 })
    expect(RunTimeline.waiting(again.view)).toBe("approval")
    expect(ctx.tickets.writes).toEqual([])

    await ctx.reviewer.permission.reply(pending(again.view).id, "once")
    const done = await follow(ctx.requester.client, again.view)
    const call = done.view.trace.find((item) => item.kind === "tool")
    expect(call).toMatchObject({ permission: { state: "once", edit: { edited: '{"amount":43}' } } })
    expect(reads(done.view, []).timeline).toContain(`${TICKET_TOOL}: confirmed`)
    expect(ctx.tickets.writes.map((write) => write.body)).toEqual([{ amount: 43 }])
    expect(reads((await reload(ctx.requester.client, run.id)).view, [])).toEqual(reads(done.view, []))
  })

  test("a waiting approval is proposed, not done", async () => {
    const { ctx, run, live } = await review([turns.ticket(), turns.submit()], {
      until: (event) => event.type === "permission.asked",
    })
    const reloaded = RunTimeline.fold(await ctx.requester.client.run.get(run.id), live.streamed)
    for (const view of [live.view, reloaded]) {
      expect(reads(view, [])).toMatchObject({
        status: "running",
        waiting: "approval",
        answer: null,
        timeline: [`${TICKET_TOOL}: proposed`],
        problems: [],
      })
    }
    await ctx.requester.client.run.cancel(run.id)
  })

  test("a write the process died during stays unknown when its retry is declined", async () => {
    const world = await restartable([{ calls: [{ name: TICKET_TOOL, arguments: { amount: 42 } }] }, { text: "Stop." }])
    const run = await world.client.run.create({ task: "Create the ticket.", agentID: world.agentID })
    const before = await follow(world.client, RunTimeline.fromInfo(run), {
      reply: "once",
      until: (event) => event.type === "permission.replied",
    })
    while (world.writes() === 0) await Bun.sleep(5)

    const second = await world.restart()
    const after = await follow(second.client, before.view, { reply: "reject" })
    const said = await check("interruptedWrite", second.client, run, {
      view: after.view,
      streamed: [...before.streamed, ...after.streamed],
    })

    expect(world.writes()).toBe(1)
    expect(said.problems).toEqual([`${TICKET_TOOL}: interrupted`])
    expect(said.timeline).toContain(`${TICKET_TOOL}: unknown`)
  })
})

/** A server whose ticket write never answers, and a second one over the same stores that takes its run over. */
async function restartable(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-timeline-"))
  const config = await Config.load({ directory })
  const release = Promise.withResolvers<void>()
  let writes = 0
  const service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch() {
      writes++
      await release.promise
      return Response.json({ id: ExpenseReview.TICKET_ID })
    },
  })
  const files = FileStore.memory()
  const runs = Store.memory()
  const identity = IdentityStore.memory()
  const shared = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: ScriptedModel.create(script).model,
  }
  const started: (() => Promise<void>)[] = []
  async function listen(store: ReturnType<typeof Store.memory>) {
    const application = await Server.compose(config, { newInstallMode: "observe", ...shared, runs: store })
    const server = Server.listen(application, { port: 0 })
    started.push(async () => {
      server.stop(true)
      await application.builder.close()
    })
    return { url: server.url.origin, app: application.builder }
  }
  cleanup.push(async () => {
    release.resolve()
    for (const close of started.reverse()) await close()
    service.stop(true)
    await rm(directory, { recursive: true, force: true })
  })

  const first = await listen(runs)
  await first.app.settings.update({ ...first.app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const admin = await adminSession(first.url, identity)
  const requester = await userSession(first.url, identity, { email: "requester@example.test" })
  const created = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "tickets",
      description: "Synthetic tickets service.",
      prefix: "tickets",
      sources: [
        {
          type: "api",
          id: "tickets-api",
          name: "Tickets API",
          baseUrl: `http://127.0.0.1:${service.port}`,
          allowHosts: ["127.0.0.1"],
          limits: {
            timeoutMs: 30_000,
            maxRequestBytes: 4096,
            maxResponseBytes: 2000,
            maxRedirects: 0,
            retries: 0,
            rateLimitPerMinute: 0,
          },
          operations: [
            {
              name: "create_ticket",
              description: "Create one review ticket.",
              method: "POST",
              path: "/tickets",
              parameters: { type: "object", additionalProperties: false, properties: { amount: { type: "number" } } },
              response: { select: ["id"], maxBytes: 2000 },
              risk: "write",
              fixed: { query: {} },
            },
          ],
        },
      ],
    }),
  )
  const published = await admin.client.toolbox.publish(created.id, {})
  const approval = await admin.client.registry.create({
    kind: "policy",
    name: "ticket-approval",
    spec: { rules: { [TICKET_TOOL]: "ask" } },
  })
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "ticket-writer",
      prompt: "Create the ticket.",
      tools: [{ toolbox: created.id, version: published.publishedVersion! }],
      policies: [approval.id],
    }),
  )
  const token = await tokenFor(first.url, requester.account.email, requester.password, ["read", "write"])

  return {
    client: Client.create({ baseUrl: first.url, token }),
    agentID: agent.id,
    writes: () => writes,
    async restart() {
      const second = await listen({ ...runs, orphans: () => runs.orphans(Number.MAX_SAFE_INTEGER) })
      await second.app.engine.recover({ resume: true })
      return { client: Client.create({ baseUrl: second.url, token }) }
    },
  }
}
