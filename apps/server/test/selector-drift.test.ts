/**
 * Does the server validate a run against the same agent definition that it executes?
 *
 * The published version requires a reference number; the saved draft requires a PDF receipt and a numeric amount.
 * `test.failing` marks a known deviation: the body states the correct behavior, so the marker must be removed once
 * AGE-4 or AGE-5 makes it pass.
 */
import { describe, expect, test } from "bun:test"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import type { Run } from "@xone/contracts/run"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

const PUBLISHED = "PUBLISHED-DEFINITION"
const DRAFT = "DRAFT-DEFINITION"

const PDF = { name: "receipt.pdf", type: "application/pdf" }
const TEXT = { name: "receipt.txt", type: "text/plain" }
const IMAGE = { name: "receipt.png", type: "image/png" }

const spec = (marker: string, field: string, type: string, files: { accept: string[]; min?: number }) => ({
  name: "expense-intake",
  prompt: marker,
  io: { input: { schema: { type: "object", properties: { [field]: { type } }, required: [field] }, files } },
})

const publishedSpec = spec(PUBLISHED, "reference", "string", { accept: [PDF.type, TEXT.type] })
const draftSpec = spec(DRAFT, "amount", "number", { accept: [PDF.type], min: 1 })

/** One tool call and an answer, so an accepted run has both model and tool calls to count. */
const script = (): ScriptedModel.Reply[] => [
  { calls: [{ name: "get_current_time", arguments: {} }] },
  { text: "Done." },
]

/**
 * A real server with an imported, never published agent. Sessions opened before `release` are not pinned to a
 * version; sessions opened after it are pinned to the published one.
 */
async function world(runs: Store.Store = Store.memory()) {
  const project = await tmpProject()
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script())
  const application = await Server.compose(project.config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs,
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  const { client } = await adminSession(server.url.origin, identity)

  const toolbox = await client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["get_current_time"] }],
  })
  const version = (await client.toolbox.publish(toolbox.id, {})).publishedVersion
  if (version === null) throw new Error("The core toolbox was not published")
  const tools = [{ toolbox: toolbox.id, version }]
  // Import is the one public route that creates an agent without publishing it.
  const { spec: imported } = await client.agent.import({
    manifest: { apiVersion: "xone.dev/agent/v1", name: publishedSpec.name },
  })
  const agentID = imported.id

  const publish = async (next: ReturnType<typeof spec>) => {
    await client.agent.saveDraft(agentID, { ...next, tools })
    await client.agent.publish(agentID)
  }
  const openSession = async () => (await client.session.create({ agentID })).id

  return {
    client,
    agentID,
    scripted,
    engine: application.builder.engine,
    publish,
    openSession,
    /** Publishes version 1, then saves the draft that differs from it. */
    async release() {
      await publish(publishedSpec)
      await client.agent.saveDraft(agentID, { ...draftSpec, tools })
    },
    async upload(sessionID: string, file: { name: string; type: string }) {
      const body = new Blob(["synthetic receipt, total 42"], { type: file.type })
      return (await client.session.upload(sessionID, body, file.name)).id
    },
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await application.builder.close()
      await project[Symbol.asyncDispose]()
    },
  }
}

type World = Awaited<ReturnType<typeof world>>

/** Sends one launch and records everything observable about what it did. */
async function launch(ctx: World, request: Omit<Run.CreateInput, "agentID">) {
  const before = (await ctx.client.run.list()).length
  const response = await ctx.client.run.create({ agentID: ctx.agentID, ...request }).then(
    (run) => ({ status: 201, run, message: "" }),
    (cause: { status: number; message: string }) => ({ status: cause.status, run: undefined, message: cause.message }),
  )
  if (response.run)
    await ctx.client.run.events(response.run.id, {
      onEvent(event) {
        if (event.type === "permission.asked") void ctx.client.permission.reply(event.request.id, "once")
      },
    })
  const run = response.run && (await ctx.client.run.get(response.run.id))
  const system = ctx.scripted.requests[0]?.messages.find((message) => message.role === "system")
  return {
    status: response.status,
    message: response.message,
    newRuns: (await ctx.client.run.list()).length - before,
    /** The definition the model was given. */
    marker: [PUBLISHED, DRAFT].find((marker) => system?.content?.includes(marker)),
    /** The agent version stored on the run. A draft run stores none, so its draft revision cannot be observed. */
    agentPin: run?.parts?.find((part) => part.kind === "agent")?.version,
    modelCalls: ctx.scripted.requests.length,
    toolCalls: run?.toolCalls ?? 0,
  }
}

type Observation = Awaited<ReturnType<typeof launch>>

function expectAccepted(seen: Observation, definition: typeof PUBLISHED | typeof DRAFT) {
  expect(seen).toMatchObject({ status: 201, newRuns: 1, marker: definition, modelCalls: 2, toolCalls: 1 })
  if (definition === PUBLISHED) expect(seen.agentPin).toBe(1)
}

function expectRejected(seen: Observation, reason: string) {
  expect(seen).toMatchObject({ status: 400, newRuns: 0, modelCalls: 0, toolCalls: 0 })
  expect(seen.message).toContain(reason)
}

const receipt = { inputs: { amount: 42 }, file: PDF }
const reference = { inputs: { reference: "REF-0001" }, file: undefined }

/** Runs one launch in its own session, opened either side of the first publish. */
async function inSession(
  opened: "before" | "after",
  request: { draft?: boolean; inputs: Record<string, unknown>; file?: { name: string; type: string } },
) {
  const ctx = await world()
  const early = opened === "before" ? await ctx.openSession() : undefined
  await ctx.release()
  const sessionID = early ?? (await ctx.openSession())
  const attachments = request.file ? [await ctx.upload(sessionID, request.file)] : undefined
  const seen = await launch(ctx, {
    sessionID,
    inputs: request.inputs,
    ...(request.draft ? { draft: true } : {}),
    ...(attachments ? { attachments } : {}),
  })
  return { seen, [Symbol.asyncDispose]: () => ctx[Symbol.asyncDispose]() }
}

test("a session is pinned to the published version only when it was opened after publishing", async () => {
  await using ctx = await world()
  const early = await ctx.openSession()
  await ctx.release()
  const late = await ctx.openSession()

  expect((await ctx.engine.getSession(early))?.agentVersion).toBeUndefined()
  expect((await ctx.engine.getSession(late))?.agentVersion).toBe(1)
})

describe("session opened after publishing (the normal API flow)", () => {
  // Deviation: validation ignores `draft` and checks the published schema, so the draft's input is refused.
  // The session's version pin would also override `draft` at execution.
  test.failing("saved draft, PDF receipt and amount: accepted", async () => {
    await using result = await inSession("after", { draft: true, ...receipt })
    expectAccepted(result.seen, DRAFT)
  })

  // Deviation: validation checks the published schema, and the session's version pin then silently replaces the
  // requested draft, so the published version runs.
  test.failing("saved draft, reference only: rejected", async () => {
    await using result = await inSession("after", { draft: true, ...reference })
    expectRejected(result.seen, "attachments")
  })

  test("published, PDF receipt and amount: rejected", async () => {
    await using result = await inSession("after", receipt)
    expectRejected(result.seen, "reference")
  })

  test("published, reference only: accepted", async () => {
    await using result = await inSession("after", reference)
    expectAccepted(result.seen, PUBLISHED)
  })
})

/** No pin here, so `draft` reaches execution and only the choice made by validation is under test. */
describe("session opened before the first publish (no version pin)", () => {
  // Deviation: validation ignores `draft` and checks the published schema, so the draft's input is refused.
  test.failing("saved draft, PDF receipt and amount: accepted", async () => {
    await using result = await inSession("before", { draft: true, ...receipt })
    expectAccepted(result.seen, DRAFT)
  })

  // Deviation: input is validated against the published schema and executed with the draft, which never accepted it.
  test.failing("saved draft, reference only: rejected", async () => {
    await using result = await inSession("before", { draft: true, ...reference })
    expectRejected(result.seen, "attachments")
  })

  test("published, PDF receipt and amount: rejected", async () => {
    await using result = await inSession("before", receipt)
    expectRejected(result.seen, "reference")
  })

  test("published, reference only: accepted", async () => {
    await using result = await inSession("before", reference)
    expectAccepted(result.seen, PUBLISHED)
  })
})

describe("files", () => {
  test("published, a file type it does not accept: rejected", async () => {
    await using result = await inSession("after", { inputs: reference.inputs, file: IMAGE })
    expectRejected(result.seen, "is not accepted")
  })

  // Deviation: the published version accepts text files and the draft does not; the published rule is applied.
  // The inputs satisfy both schemas, so only the file type can decide.
  test.failing("saved draft, a file type only the published version accepts: rejected", async () => {
    await using result = await inSession("before", {
      draft: true,
      inputs: { ...reference.inputs, ...receipt.inputs },
      file: TEXT,
    })
    expectRejected(result.seen, "is not accepted")
  })

  for (const draft of [false, true]) {
    test(`${draft ? "saved draft" : "published"}, a file uploaded to another session: rejected`, async () => {
      await using ctx = await world()
      const session = await ctx.openSession()
      const other = await ctx.openSession()
      await ctx.release()
      const attachments = [await ctx.upload(other, PDF)]

      const inputs = draft ? receipt.inputs : reference.inputs
      expectRejected(
        await launch(ctx, { sessionID: session, inputs, attachments, ...(draft ? { draft: true } : {}) }),
        "is not in this session workspace",
      )
    })
  }
})

// Deviation: validation ignores `version` and checks what `production` points to.
test.failing("an explicit older version is validated against that version, not production", async () => {
  await using ctx = await world()
  await ctx.publish(publishedSpec)
  await ctx.publish(draftSpec)

  expectAccepted(await launch(ctx, { version: 1, inputs: reference.inputs }), PUBLISHED)
})

/**
 * The memory run store with a gate on the second read of an armed session. The first read is the handler's access
 * check, before validation; the second is the engine's, after validation and before it resolves the agent.
 */
function gatedRuns() {
  const store = Store.memory()
  const reached = Promise.withResolvers<void>()
  const opened = Promise.withResolvers<void>()
  let armed: string | undefined
  let reads = 0
  const runs: Store.Store = {
    ...store,
    async getSession(sessionID) {
      if (sessionID === armed && ++reads === 2) {
        reached.resolve()
        await opened.promise
      }
      return store.getSession(sessionID)
    },
  }
  return {
    runs,
    arm: (sessionID: string) => void (armed = sessionID),
    reached: reached.promise,
    open: () => opened.resolve(),
  }
}

/** Launches a reference-only request with `production` at version 1, running `between` after it was validated. */
async function pausedLaunch(between: (ctx: World) => Promise<unknown>) {
  const gate = gatedRuns()
  await using ctx = await world(gate.runs)
  const sessionID = await ctx.openSession()
  await ctx.publish(publishedSpec)
  await ctx.publish(draftSpec)
  await ctx.client.agent.promote(ctx.agentID, "production", { version: 1 })

  gate.arm(sessionID)
  const launched = launch(ctx, { sessionID, inputs: reference.inputs })
  // A launch that settles without reaching the gate must fail here instead of hanging.
  await Promise.race([
    gate.reached,
    launched.then((seen) => Promise.reject(new Error(`Never paused: ${JSON.stringify(seen)}`))),
  ])
  await between(ctx)
  gate.open()
  // Awaited here so the server outlives the launch.
  return await launched
}

test("a launch paused between validation and start runs the validated version when nothing moves", async () => {
  expectAccepted(await pausedLaunch(async () => undefined), PUBLISHED)
})

// Deviation: the label is resolved twice. Version 1 validates the input, then version 2 executes it.
test.failing("moving production between validation and launch does not change what runs", async () => {
  expectAccepted(
    await pausedLaunch((ctx) => ctx.client.agent.promote(ctx.agentID, "production", { version: 2 })),
    PUBLISHED,
  )
})
