/**
 * The AGE-31 expense review: one synthetic receipt, policy and ticket, set up as versioned data through the real API.
 * Add a capability by adding a resource in `start`, a model turn in `turns` or a field in `capture`.
 */
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../../src/server"
import { adminSession, tokenFor, userSession } from "./client"

export * as ExpenseReview from "./expense-review"

export const TICKET_TOOL = "tickets_create_ticket"
export const TICKET_ID = "TICKET-0001"
export const REPORT = "review-report.md"
export const RESULT = { amount: 42, decision: "review" }
export const POLICY_TEXT = "Expense policy: a claim above 25 units needs review before payment."
export const PROMPT = "Review expense claims. Version one."

const RECEIPT = "%PDF-1.4\n% Synthetic receipt. Item: notebook. Amount: 42\n%%EOF\n"

/** Model turns of the review, in the order a full run takes them. A test composes the ones its case needs. */
export const turns = {
  /** The parent delegates, then the child reads the category limit and answers. */
  lookup: (): ScriptedModel.Reply[] => [
    {
      calls: [
        { name: "task", arguments: { agent: "limit-reader", description: "Read limit", prompt: "Read the limit." } },
      ],
    },
    { calls: [{ name: "limits_get_limit", arguments: { category: "supplies" } }] },
    { text: "The limit is 25." },
  ],
  cite: (): ScriptedModel.Reply => ({
    calls: [{ name: "knowledge_search", arguments: { query: "claim above 25 needs review" } }],
  }),
  report: (): ScriptedModel.Reply => ({
    calls: [
      {
        name: "write_file",
        // Without a media type the write is stored as text/plain and does not satisfy the required file.
        arguments: { filename: REPORT, mediaType: "text/markdown", content: "# Review\n\nAmount 42 needs review.\n" },
      },
    ],
  }),
  ticket: (amount = 42): ScriptedModel.Reply => ({
    calls: [{ name: TICKET_TOOL, arguments: { amount } }],
  }),
  submit: (): ScriptedModel.Reply => ({
    text: "The claim needs review.",
    calls: [{ name: "submit_result", arguments: RESULT }],
  }),
  say: (text: string): ScriptedModel.Reply => ({ text }),
}

export type Scenario = Awaited<ReturnType<typeof start>>

/**
 * A real server on a free port, a counting ticket service and the expense review's resources. `lookup` lets the
 * ticket operation ask the service what exists. `dies` makes this server's lease look expired, so `restart` takes
 * its runs over.
 */
export async function start(script: ScriptedModel.Reply[], options: { lookup?: boolean; dies?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-expense-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script)
  const runs = Store.memory()
  const stores = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    knowledgeStore: KnowledgeStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
  }
  const application = await Server.compose(config, {
    ...stores,
    runs: options.dies ? { ...runs, heartbeat: (owner) => runs.heartbeat(owner, 0) } : runs,
    model: scripted.model,
  })
  const app = application.builder
  // Platform settings only: the report write needs no approval, and the local ticket service may be reached.
  await app.settings.update({
    ...app.settings.get(),
    permission: { write_file: "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  const tickets = ticketService()
  const url = server.url.origin

  const restarted: (() => unknown)[] = []
  /** Another server process over the same stores, as after this one's death. It resumes what was left running. */
  async function restart(replies: ScriptedModel.Reply[]) {
    const next = await Server.compose(config, { ...stores, runs, model: ScriptedModel.create(replies).model })
    const listening = Server.listen(next, { port: 0 })
    restarted.push(async () => {
      listening.stop(true)
      await next.builder.close()
    })
    const client = Client.create({
      baseUrl: listening.url.origin,
      token: await tokenFor(listening.url.origin, requester.account.email, requester.password, ["read", "write"]),
    })
    return { client, engine: next.builder.engine }
  }

  async function close() {
    await Promise.all(restarted.map((stop) => stop()))
    tickets.stop()
    server.stop(true)
    await app.close()
    await rm(directory, { recursive: true, force: true })
  }

  const resources = await provision(url, identity, tickets.url, options.lookup).catch(async (cause: unknown) => {
    await close()
    throw cause
  })
  const { admin, requester, reviewer, agent } = resources

  /** A new session holding its own copy of the synthetic receipt. */
  async function upload(client: Client.Client = requester.client, type = "application/pdf", name = "receipt.pdf") {
    const session = await client.session.create({ agentID: agent.id })
    const file = await client.session.upload(session.id, new Blob([RECEIPT], { type }), name)
    return { sessionID: session.id, attachments: [file.id] }
  }

  async function launch() {
    return requester.client.run.create({ task: "Review the attached receipt.", ...(await upload()) })
  }

  /**
   * Follows a run from the start until it ends or `until` matches, answering each approval as the reviewer when
   * `reply` is given.
   */
  async function follow(
    runID: string,
    options: { reply?: Permission.Reply; until?: (event: Event.Streamed) => boolean } = {},
  ) {
    const events: Event.Info[] = []
    const replies: Promise<unknown>[] = []
    const controller = new AbortController()
    await requester.client.run
      .events(runID, {
        signal: controller.signal,
        onEvent(event) {
          if (!("seq" in event)) return
          events.push(event)
          if (event.type === "permission.asked" && options.reply)
            replies.push(reviewer.permission.reply(event.request.id, options.reply))
          if (options.until?.(event)) controller.abort()
        },
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) throw cause
      })
    await Promise.all(replies)
    return events
  }

  /** Everything a later phase compares, read back with the original run ID. */
  async function capture(runID: string, events: Event.Info[]) {
    const run = await requester.client.run.get(runID)
    const detail = await admin.client.agent.get(agent.id)
    const childIDs = events.flatMap((event) => (event.type === "subagent.started" ? [event.childRunID] : []))
    return {
      runID,
      childIDs,
      revision: "revision" in detail ? detail.revision : undefined,
      version: run.parts?.find((part) => part.kind === "agent" && part.id === agent.id)?.version,
      pins: run.pins ?? [],
      parts: run.parts ?? [],
      seq: events.map((event) => event.seq),
      decisions: events.flatMap((event) => (event.type === "permission.replied" ? [event.reply] : [])),
      ticketWrites: tickets.writes.length,
      usage: run.usage,
      reports: await requester.client.run.artifacts(runID),
      run,
    }
  }

  return {
    url,
    identity,
    ...resources,
    requests: scripted.requests,
    tickets,
    runs,
    restart,
    upload,
    launch,
    follow,
    capture,
    close,
  }
}

/** The tool results that confirm a ticket: an allowed, successful call that returned the service's ticket ID. */
export function confirmations(events: Event.Info[]) {
  return ticketResults(events).filter(
    (event) => !event.isError && event.approval === "allowed" && event.output === JSON.stringify({ id: TICKET_ID }),
  )
}

export function ticketResults(events: Event.Info[]) {
  return events.filter(
    (event): event is Event.Of<"tool.finished"> => event.type === "tool.finished" && event.tool === TICKET_TOOL,
  )
}

/** The model-facing requests as text, to see which prompt a run was answered under. */
export function systemPrompt(request: Model.Request) {
  return String(request.messages[0]?.content)
}

async function provision(url: string, identity: IdentityStore.Store, ticketUrl: string, lookup?: boolean) {
  const admin = await adminSession(url, identity)
  const requester = await userSession(url, identity, { email: "requester@example.test" })
  // The requester's own approval credential: no admin scope. Only the run's user or an admin may answer.
  const reviewer = Client.create({
    baseUrl: url,
    token: await tokenFor(url, requester.account.email, requester.password, ["read", "write"]),
  })

  const publish = async (input: Toolbox.Input) => {
    const created = await admin.client.toolbox.create(input)
    const published = await admin.client.toolbox.publish(created.id, {})
    if (published.publishedVersion === null) throw new Error(`Toolbox '${created.id}' was not published`)
    return { toolbox: created.id, version: published.publishedVersion }
  }
  const core = await publish(
    Toolbox.Input.parse({
      name: "expense-files",
      prefix: "core",
      sources: [{ type: "native", tools: ["write_file", "knowledge_search"] }],
    }),
  )
  const ticketBox = await publish(
    httpToolbox("tickets", ticketUrl, {
      name: "create_ticket",
      description: "Create one review ticket.",
      method: "POST",
      path: "/tickets",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["amount"],
        properties: { amount: { type: "number" } },
      },
      response: { select: ["id"], maxBytes: 2000 },
      risk: "write",
      ...(lookup
        ? {
            lookup: {
              path: "/tickets",
              query: { key: "{idempotencyKey}" },
              items: "items",
              match: "key",
              reference: "id",
            },
          }
        : {}),
    }),
  )
  const limitBox = await publish(
    httpToolbox("limits", ticketUrl, {
      name: "get_limit",
      description: "Read the review limit of one category.",
      method: "GET",
      path: "/limits/{category}",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["category"],
        properties: { category: { type: "string" } },
      },
      response: { select: ["limit"], maxBytes: 2000 },
      risk: "read",
    }),
  )

  const knowledge = await admin.client.knowledge.create({ name: "expense-policy", visibility: "org" })
  const document = await admin.client.knowledge.upload(
    knowledge.id,
    new Blob([POLICY_TEXT], { type: "text/plain" }),
    "expense-policy.txt",
  )
  const approval = await admin.client.registry.create({
    kind: "policy",
    name: "ticket-approval",
    spec: { rules: { [TICKET_TOOL]: "ask" } },
  })
  const child = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "limit-reader",
      description: "Reads category limits.",
      mode: "subagent",
      prompt: "Read the limit and report it.",
      tools: [limitBox],
    }),
  )
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "expense-reviewer",
      prompt: PROMPT,
      // A child is never allowed more than its parent, so the parent holds the read tool too. Without it the
      // child's read would ask for approval.
      tools: [core, ticketBox, limitBox],
      knowledgeBases: [knowledge.id],
      subagents: [child.id],
      policies: [approval.id],
      io: {
        input: { files: { accept: ["application/pdf"], min: 1, max: 1 } },
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["amount", "decision"],
            properties: { amount: { type: "number" }, decision: { type: "string", enum: ["approve", "review"] } },
          },
          files: [{ name: REPORT, mediaType: "text/markdown", required: true }],
        },
      },
    }),
  )
  return { admin, requester, reviewer, agent, child, approval, document, ticketBox }
}

function httpToolbox(prefix: string, baseUrl: string, operation: object) {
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
        // Retries are allowed on purpose: a write must still be sent only once.
        limits: {
          timeoutMs: 1000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 0,
          retries: 2,
          rateLimitPerMinute: 0,
        },
        operations: [{ ...operation, fixed: { query: {} } }],
      },
    ],
  })
}

/**
 * Counts ticket writes. `hold()` makes it take later writes and never answer them: a lost acknowledgement. `GET
 * /tickets` lists what was created with the key each was sent with.
 */
function ticketService() {
  const writes: { body: unknown; idempotencyKey: string | null }[] = []
  const release = Promise.withResolvers<void>()
  let holding = false
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method !== "POST")
        return new URL(request.url).pathname === "/tickets"
          ? Response.json({ items: writes.map((write) => ({ id: TICKET_ID, key: write.idempotencyKey })) })
          : Response.json({ limit: 25 })
      writes.push({ body: await request.json(), idempotencyKey: request.headers.get("idempotency-key") })
      if (holding) await release.promise
      return Response.json({ id: TICKET_ID })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    writes,
    hold: () => {
      holding = true
    },
    stop() {
      release.resolve()
      server.stop(true)
    },
  }
}
