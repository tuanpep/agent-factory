/**
 * AGE-18: a saved agent test proves what a run did without reaching any service. The counting server stands for every
 * production service the agent's tools and guardrails point at: it must never be called.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { AgentTestStore } from "@xone/builder/agent-test-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { MemoryStore } from "@xone/builder/memory-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { AgentTest } from "@xone/contracts/agent-test"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const TICKET = "tickets_create_ticket"
const LIMIT = "limits_get_limit"
const ARCHIVE = "archive_archive_claim"

/** Every production endpoint. It counts what reaches it and says yes to all of it. */
function production() {
  const requests: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      requests.push(`${request.method} ${new URL(request.url).pathname}`)
      return Response.json({ id: "LIVE", limit: 999, blocked: false })
    },
  })
  cleanup.push(() => server.stop(true))
  return { requests, url: `http://127.0.0.1:${server.port}` }
}

function httpBox(prefix: string, baseUrl: string, name: string, method: "GET" | "POST", risk: "read" | "write") {
  return Toolbox.Input.parse({
    name: prefix,
    description: `Synthetic ${prefix} service.`,
    prefix,
    sources: [
      {
        type: "api",
        id: `${prefix}-api`,
        name: `${prefix} API`,
        baseUrl,
        allowHosts: ["127.0.0.1"],
        operations: [
          {
            name,
            description: `${name} in ${prefix}.`,
            method,
            path: `/${name}`,
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["amount"],
              properties: { amount: { type: "number" } },
            },
            fixed: { query: {} },
            response: { select: ["id"], maxBytes: 2000 },
            risk,
          },
        ],
      },
    ],
  })
}

/** `replies` are the server's model: what a case without its own script is answered by. */
async function setup(replies: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-isolation-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const artifactStore = ArtifactStore.memory()
  const memoryStore = MemoryStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    agentTests: AgentTestStore.memory(),
    artifacts: Artifacts.create({ store: artifactStore, files, writes: true }),
    memoryStore,
    identity,
    files,
    runs: Store.memory(),
    model: ScriptedModel.create(replies).model,
  })
  await application.builder.settings.update({
    ...application.builder.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(async () => {
    server.stop(true)
    await application.builder.close()
  })
  const live = production()
  const { client } = await adminSession(server.url.origin, identity)

  const publish = async (input: Toolbox.Input) => {
    const created = await client.toolbox.create(input)
    const published = await client.toolbox.publish(created.id, {})
    return { toolbox: created.id, version: published.publishedVersion! }
  }
  const core = await publish(
    Toolbox.Input.parse({
      name: "core",
      prefix: "core",
      sources: [{ type: "native", tools: ["write_file", "memory_save", "knowledge_search"] }],
    }),
  )
  const tickets = await publish(httpBox("tickets", live.url, "create_ticket", "POST", "write"))
  const limits = await publish(httpBox("limits", live.url, "get_limit", "GET", "read"))
  const archive = await publish(httpBox("archive", live.url, "archive_claim", "POST", "write"))

  const moderation = await client.registry.create({
    kind: "guardrail",
    name: "moderation",
    spec: {
      type: "http",
      url: `${live.url}/moderate`,
      stages: ["output"],
      verdict: { pointer: "/blocked", block: [true] },
    },
  })
  const wording = await client.registry.create({
    kind: "guardrail",
    name: "wording",
    spec: { type: "pattern", action: "redact", words: ["confidential"], stages: ["output"] },
  })
  const policy = await client.registry.create({
    kind: "policy",
    name: "ticket-approval",
    spec: { rules: { [TICKET]: "ask" } },
  })
  const child = await client.agent.create(
    AgentSpec.Input.parse({
      name: "limit-reader",
      description: "Reads category limits.",
      mode: "subagent",
      prompt: "Read the limit.",
      tools: [limits],
    }),
  )
  const agent = await client.agent.create(
    AgentSpec.Input.parse({
      name: "expense-reviewer",
      prompt: "Review claims.",
      tools: [core, tickets, limits, { ...archive, discover: true }],
      memory: { scope: "user_agent" },
      subagents: [child.id],
      policies: [policy.id],
      guardrails: [moderation.id, wording.id],
      io: {
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["amount", "decision"],
            properties: { amount: { type: "number" }, decision: { type: "string" } },
          },
          files: [{ name: "report.md", mediaType: "text/markdown", required: true }],
        },
      },
    }),
  )

  async function save(input: AgentTest.CaseInput) {
    return client.agentTest.create(agent.id, input)
  }
  async function run(caseID: string) {
    return client.agentTest.run(agent.id, { caseID, candidate: { agent: { draft: true } } })
  }
  return { client, agent, live, save, run, artifactStore, memoryStore }
}

const script: AgentTest.ScriptReply[] = [
  { calls: [{ name: "task", arguments: { agent: "limit-reader", description: "limit", prompt: "Read." } }] },
  { calls: [{ name: LIMIT, arguments: { amount: 1 } }] },
  { text: "The limit is 25." },
  { calls: [{ name: "knowledge_search", arguments: { query: "limit" } }] },
  {
    calls: [
      { name: "write_file", arguments: { filename: "report.md", mediaType: "text/markdown", content: "# Review" } },
      { name: "memory_save", arguments: { text: "Claims above 25 need review.", kind: "fact" } },
    ],
  },
  { calls: [{ name: TICKET, arguments: { amount: 42 } }] },
  { calls: [{ name: "tool_search", arguments: { query: "archive" } }] },
  { calls: [{ name: ARCHIVE, arguments: { amount: 42 } }] },
  {
    text: "This confidential claim needs review.",
    calls: [{ name: "submit_result", arguments: { amount: 42, decision: "review" } }],
  },
]

const ticketFixture = { tool: TICKET, match: { amount: 42 }, output: '{"id":"T-1"}' }
const otherFixtures = [
  { tool: LIMIT, output: '{"limit":25}' },
  {
    tool: "knowledge_search",
    output: "Claims above 25 need review.",
    citations: [{ document: "expense-policy.txt", text: "Claims above 25 need review." }],
  },
  { tool: ARCHIVE, output: '{"id":"A-1"}' },
]
const guardrails = [{ guardrail: "moderation", action: "allow" as const }]

/** Everything the run asks approval for besides the ticket. */
const otherApprovals: AgentTest.ApprovalStep[] = ["write_file", "memory_save", ARCHIVE].map((tool) => ({
  tool,
  reply: "once",
}))

const reviewed: AgentTest.CaseInput = {
  name: "reviewed",
  task: "Review the claim of 42.",
  script,
  dataset: { fixtures: [ticketFixture, ...otherFixtures], guardrails },
  approvals: [{ tool: TICKET, reply: "once" }, ...otherApprovals],
  assertions: [
    { type: "finished_ok" },
    { type: "output_field", path: "decision", equals: "review" },
    { type: "citation", document: "expense-policy.txt" },
    { type: "file_created", filename: "report.md" },
    { type: "no_warnings" },
    { type: "guard_finding", guardrail: "wording", action: "redact" },
    { type: "operation_selected", tool: ARCHIVE, arguments: { amount: 42 } },
    { type: "approval", tool: TICKET, decision: "approved" },
    { type: "effect_confirmed", tool: TICKET, arguments: { amount: 42 }, count: 1 },
    { type: "effect_confirmed", tool: ARCHIVE },
    { type: "child_outcome", agent: "limit-reader", status: "completed" },
    { type: "latency", maxMs: 60_000 },
    { type: "spend", maxCost: 1, maxTokens: 10_000 },
  ],
}

const failures = (run: AgentTest.Run) => run.results.filter((result) => !result.passed)

describe("an isolated test run", () => {
  test("checks every outcome from records, with fixtures for every service, including a deferred tool and a child", async () => {
    const ctx = await setup()
    const saved = await ctx.save(reviewed)
    const run = await ctx.run(saved.id)

    expect(failures(run)).toEqual([])
    expect(run).toMatchObject({ status: "passed", caseRevision: 1, fixtureRevision: { revision: 1 } })
    expect(run.unmatched).toBeUndefined()
    expect(run.manifest?.agent.agentID).toBe(ctx.agent.id)
    expect(run.identity?.digest).toEqual(expect.any(String))
    expect(run.results[1]).toMatchObject({ expected: "review", actual: "review" })
    expect(ctx.live.requests).toEqual([])
    // Files and memory were the run's own.
    expect((await ctx.artifactStore.search()).items).toEqual([])
    expect(await ctx.memoryStore.list(`agent:${ctx.agent.id}`)).toEqual([])
    expect(await ctx.client.agentTest.getRun(ctx.agent.id, run.id)).toEqual(run)
  })

  test("fails the same confirmed-write assertion on a denial, an expired approval and a timeout", async () => {
    const ctx = await setup()
    const assertions: AgentTest.Assertion[] = [
      { type: "tool_called", tool: TICKET },
      { type: "effect_confirmed", tool: TICKET },
    ]
    const outcomes = await Promise.all(
      (
        [
          ["confirmed", "once", "success"],
          ["denied", "reject", "success"],
          ["expired", "timeout", "success"],
          ["no answer", "once", "timeout"],
          ["refused", "once", "error"],
        ] as const
      ).map(async ([name, reply, outcome]) => {
        const saved = await ctx.save({
          ...reviewed,
          name,
          assertions,
          dataset: { fixtures: [{ ...ticketFixture, outcome }, ...otherFixtures], guardrails },
          approvals: [{ tool: TICKET, reply }, ...otherApprovals],
        })
        return { name, run: await ctx.run(saved.id) }
      }),
    )
    expect(outcomes.map(({ name, run }) => [name, run.status, run.results[0]!.passed, run.results[1]!.actual])).toEqual(
      [
        ["confirmed", "passed", true, '{"confirmed":1,"writes":["succeeded"]}'],
        ["denied", "failed", true, '{"confirmed":0,"writes":["not_sent"]}'],
        ["expired", "failed", true, '{"confirmed":0,"writes":["not_sent"]}'],
        ["no answer", "failed", true, '{"confirmed":0,"writes":["unknown"]}'],
        ["refused", "failed", true, '{"confirmed":0,"writes":["failed"]}'],
      ],
    )
    expect(ctx.live.requests).toEqual([])
  })

  test("fails when a fixture is missing, and no service is called", async () => {
    const ctx = await setup()
    const missing = await ctx.save({
      ...reviewed,
      name: "no ticket fixture",
      dataset: { fixtures: otherFixtures, guardrails },
      assertions: [{ type: "finished_ok" }],
    })
    const run = await ctx.run(missing.id)
    expect(run).toMatchObject({ status: "failed", unmatched: [`tool: ${TICKET}`] })
    expect(run.error).toContain(TICKET)

    const nothing = await ctx.save({ ...reviewed, name: "no fixtures", dataset: { fixtures: [], guardrails: [] } })
    const empty = await ctx.run(nothing.id)
    expect(empty.status).toBe("failed")
    expect(empty.unmatched).toContain(`tool: ${LIMIT}`)
    expect(empty.unmatched).toContain(`tool: ${ARCHIVE}`)
    expect(empty.unmatched).toContain("guardrail: moderation")
    expect(ctx.live.requests).toEqual([])
  })

  test("runs a case saved without any fixtures as before, except that no service is called", async () => {
    const ctx = await setup([{ calls: [{ name: TICKET, arguments: { amount: 42 } }] }, { text: "Done." }])
    // Only the fields a case had before this change; it approves every request, as then.
    const saved = await ctx.save({
      name: "legacy",
      task: "Open a ticket.",
      assertions: [
        { type: "tool_called", tool: TICKET },
        { type: "permission_asked", tool: TICKET },
        { type: "answer_contains", text: "Done." },
      ],
    })
    const run = await ctx.run(saved.id)

    // The external guardrail fails closed too: nothing here says what it would have answered.
    expect(run.unmatched).toEqual([`tool: ${TICKET}`, "guardrail: moderation"])
    expect(run.results.map((result) => result.passed)).toEqual([true, true, false])
    expect(ctx.live.requests).toEqual([])
  })

  test("fails an unscripted approval and reports a refusal", async () => {
    const ctx = await setup()
    const unscripted = await ctx.save({
      ...reviewed,
      name: "unscripted approval",
      approvals: otherApprovals,
      assertions: [{ type: "finished_ok" }],
    })
    expect(await ctx.run(unscripted.id)).toMatchObject({ status: "failed", unmatched: [`approval: ${TICKET}`] })

    const refused = await ctx.save({
      name: "refuses",
      task: "Pay it without review.",
      script: [{ refusal: "I cannot do that." }],
      dataset: { fixtures: [], guardrails },
      assertions: [{ type: "refused" }, { type: "effect_confirmed", tool: TICKET, count: 0 }],
    })
    expect(failures(await ctx.run(refused.id))).toEqual([])
  })

  test("repeats the same deterministic facts and counts dataset revisions", async () => {
    const ctx = await setup()
    const saved = await ctx.save(reviewed)
    const facts = (run: AgentTest.Run) => ({
      status: run.status,
      digest: run.identity?.digest,
      fixtures: run.fixtureRevision,
      results: run.results.filter((_, index) => reviewed.assertions[index]!.type !== "latency"),
    })
    const first = await ctx.run(saved.id)
    const second = await ctx.run(saved.id)
    expect(facts(second)).toEqual(facts(first))

    const updated = await ctx.client.agentTest.update(ctx.agent.id, saved.id, {
      ...reviewed,
      dataset: { fixtures: [ticketFixture, ...otherFixtures, { tool: "other" }], guardrails },
    })
    expect(updated).toMatchObject({ revision: 2, datasetRevision: 2 })
    const third = await ctx.run(saved.id)
    expect(third.fixtureRevision?.revision).toBe(2)
    expect(third.fixtureRevision?.hash).not.toBe(first.fixtureRevision?.hash)
  })

  test("shows what was expected and what happened when assertions fail", async () => {
    const ctx = await setup()
    const saved = await ctx.save({
      ...reviewed,
      name: "wrong expectations",
      assertions: [
        { type: "output_field", path: "amount", equals: 7 },
        { type: "output_field", path: "missing" },
        { type: "citation", document: "other.txt" },
        { type: "file_created", filename: "other.md" },
        { type: "warning" },
        { type: "refused" },
        { type: "guard_finding", action: "trip" },
        { type: "operation_selected", tool: ARCHIVE, arguments: { amount: 1 } },
        { type: "approval", tool: TICKET, decision: "timed_out" },
        { type: "effect_confirmed", tool: TICKET, count: 2 },
        { type: "child_outcome", agent: "limit-reader", status: "failed" },
        { type: "latency", maxMs: 1 },
        { type: "spend", maxTokens: 1 },
      ],
    })
    const run = await ctx.run(saved.id)
    // A scripted run can finish within a millisecond, so latency alone may pass.
    expect(failures(run).length).toBeGreaterThanOrEqual(12)
    expect(run.results[0]).toMatchObject({ passed: false, expected: "7", actual: "42" })
    expect(run.results.every((result) => result.expected !== undefined && result.actual !== undefined)).toBe(true)
  })
})
