import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { Artifacts } from "@xone/builder/artifacts"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxOpenApi } from "@xone/builder/toolbox-openapi"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import { ApiDocument } from "@xone/contracts/api-document"
import { Sse } from "@xone/contracts/sse"
import { Validator } from "@seriousme/openapi-schema-validator"
import Ajv2020 from "ajv/dist/2020"
import addFormats from "ajv-formats"
import { generateApi } from "swagger-typescript-api"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { adminActor } from "../../../packages/builder/test/lib/native"
import { Policy } from "../src/auth/policy"
import { PublicApi } from "../src/public-api"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

const document = PublicApi.document()
const ajv = addFormats(new Ajv2020({ strict: false, allErrors: true }))
ajv.addSchema({ ...document, $id: "https://api.test/document" })

type Operation = { operationId: string; responses: Record<string, { content?: Record<string, unknown> }> }
const operations = Object.entries(document.paths).flatMap(([template, methods]) =>
  Object.entries(methods as Record<string, Operation>).map(([method, operation]) => ({ template, method, operation })),
)

const pointer = (...segments: string[]) =>
  `https://api.test/document#/${segments.map((part) => encodeURIComponent(part.replaceAll("/", "~1"))).join("/")}`

function expectSchema(ref: string, value: unknown) {
  const validate = ajv.getSchema(ref)
  if (!validate) throw new Error(`No schema at ${ref}`)
  validate(value)
  expect(validate.errors ?? []).toEqual([])
}

/** The responses checked against the document so far, as `operationId status`. */
const checked = new Set<string>()
const cleanup: (() => unknown)[] = []
let origin = ""
let token = ""
let agentID = ""
let application: Awaited<ReturnType<typeof Server.compose>>

beforeAll(async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-public-api-"))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const write = (name: string) => ({
    calls: [{ name: "write_file", arguments: { filename: name, content: "# hi" } }],
  })
  application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([
      write("r.md"),
      { text: "Done." },
      { text: "Again." },
      write("s.md"),
      { text: "Hello from the run." },
    ]).model,
    env: { XONE_PUBLIC_ORIGIN: "https://duck.example.test" },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  const agent = await application.builder.agents.create(
    AgentSpec.Input.parse({
      name: "assistant",
      tools: [{ toolbox: toolbox.id, version: published.publishedVersion }],
    }),
    adminActor,
  )
  if (!("spec" in agent)) throw new Error("The test agent did not compile")
  agentID = agent.spec.id
  origin = server.url.origin
  token = admin.token
})
afterAll(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

/** Calls a documented operation and checks the status and body against what the document says of it. */
async function call(
  operationId: string,
  params: Record<string, string> = {},
  init: { body?: unknown; raw?: BodyInit; headers?: Record<string, string>; query?: string } = {},
) {
  const found = operations.find((entry) => entry.operation.operationId === operationId)!
  const url = found.template.replace(/\{(\w+)\}/g, (_, name: string) => params[name]!)
  const response = await fetch(`${origin}${url}${init.query ?? ""}`, {
    method: found.method.toUpperCase(),
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      ...init.headers,
    },
    body: init.body === undefined ? init.raw : JSON.stringify(init.body),
  })
  const status = String(response.status)
  const type = response.headers.get("content-type")?.split(";")[0]
  const base = ["paths", found.template, found.method, "responses", status, "content"]
  if (!response.ok) {
    const body = await response.json()
    expectSchema(pointer("components", "responses", "Error", "content", "application/json", "schema"), body)
    return { status: response.status, body }
  }
  const documented = found.operation.responses[status]
  expect(documented, `${operationId} answered an undocumented ${status}`).toBeDefined()
  checked.add(`${operationId} ${status}`)
  if (!documented!.content) return { status: response.status, body: undefined }
  expect(Object.keys(documented!.content)).toEqual([type!])
  if (type === "application/octet-stream") return { status: response.status, body: await response.text() }
  if (type === "text/event-stream") {
    const events = Sse.parser()(await response.text()).map((data) => JSON.parse(data))
    for (const event of events) expectSchema(pointer(...base, type, "schema"), event)
    return { status: response.status, body: events }
  }
  const body = await response.json()
  expectSchema(pointer(...base, type!, "schema"), body)
  return { status: response.status, body }
}

/** The run's waiting request, once it asks. */
async function waiting(runID: string) {
  for (;;) {
    const found = (await call("wait.list", {}, { query: `?runID=${runID}` })).body[0]
    if (found) return found
    await Bun.sleep(10)
  }
}

test("the document is valid OpenAPI 3.1", async () => {
  const validator = new Validator()
  const result = await validator.validate(JSON.parse(JSON.stringify(document)))
  expect(result.errors ?? []).toEqual([])
  expect(result.valid).toBe(true)
  expect(validator.version).toBe("3.1")
  // Every request and response schema compiles as JSON Schema 2020-12.
  for (const name of Object.keys(document.components.schemas))
    expect(ajv.getSchema(pointer("components", "schemas", name))).toBeDefined()
})

test("the recorded public set is what is marked, and the policy lets a signed-in person call it", async () => {
  const record = await Bun.file(path.join(import.meta.dir, "../../../docs/public-api.md")).text()
  const recorded = [...record.matchAll(/^\| `(\w+\.\w+)` +\| ([\w-]+) +\|$/gm)].map((match) => [match[1], match[2]])
  const marked = ApiDocument.publicRoutes().map(([key]) => [key, Policy.MATRIX[key]])
  expect(recorded.toSorted()).toEqual(marked.toSorted())
  expect(marked.every(([, policy]) => policy === "authenticated" || policy === "public")).toBe(true)
  expect(operations.map((entry) => entry.operation.operationId).toSorted()).toEqual(marked.map(([key]) => key!))
})

test("our importer reads the document and lists what it cannot call", () => {
  const imported = ToolboxOpenApi.importDocument(JSON.parse(JSON.stringify(document)))
  if ("errors" in imported) throw new Error(JSON.stringify(imported.errors))
  expect(imported.operations.length).toBe(operations.length)
  const unsupported = imported.operations.filter((operation) => !operation.compatible)
  expect(unsupported.every((operation) => operation.warnings.length > 0)).toBe(true)
  // The file upload is not a JSON body, so it is listed rather than dropped.
  expect(unsupported.map((operation) => operation.key)).toContain("POST /api/sessions/{sessionID}/files")
  expect(imported.operations.find((operation) => operation.key === "GET /api/runs/{runID}")?.compatible).toBe(true)
})

test("real responses match the documented schemas", async () => {
  await call("agent.list")
  await call("agent.get", { agentID })

  const session = (await call("session.create", {}, { body: { agentID } })).body
  const sessionID: string = session.id
  const upload = await call(
    "session.upload",
    { sessionID },
    { raw: "a,b\n", headers: { "content-type": "text/csv", "X-File-Name": "data.csv" } },
  )
  const started = await call("run.create", {}, { body: { task: "Write", sessionID, attachments: [upload.body.id] } })
  const runID: string = started.body.id
  const wait = await waiting(runID)
  await call("wait.get", { waitID: wait.id })
  await call("wait.reply", { waitID: wait.id }, { body: { action: "once" } })
  // A second reply conflicts, in the error envelope.
  expect((await call("wait.reply", { waitID: wait.id }, { body: { action: "reject" } })).status).toBe(409)

  // The stream ends with the run.
  const events = (await call("run.events", { runID })).body
  expect(events.at(-1).type).toBe("run.finished")
  await call("run.get", { runID })
  const artifacts = (await call("run.artifacts", { runID })).body
  const artifactID: string = artifacts[0].id
  await call("run.download", { runID, artifactID })
  await call("artifact.list")
  const link = (await call("artifact.link", { artifactID }, { body: {} })).body
  await call("artifact.download", { artifactID }, { query: new URL(link.url, origin).search })

  await call("session.list")
  await call("session.get", { sessionID })
  await call("session.update", { sessionID }, { body: { title: "Renamed", pinned: true } })
  await call("session.tasks", { sessionID })
  const tasks = { revision: 0, objective: "Ship", items: [{ text: "Draft", status: "open" }] }
  await call("session.saveTasks", { sessionID }, { body: tasks })
  // The same revision again is a conflict, in the error envelope.
  expect((await call("session.saveTasks", { sessionID }, { body: tasks })).status).toBe(409)
  const branch = (await call("session.branch", { sessionID }, { body: { runID } })).body
  await call("run.events", { runID: branch.run.id }, { query: "?after=0" })

  const second = (await call("run.create", {}, { body: { task: "Write again" } })).body
  await waiting(second.id)
  await call("run.cancel", { runID: second.id })
  await call("run.events", { runID: second.id })
  await call("session.remove", { sessionID })

  expect((await call("run.get", { runID: "run_missing" })).status).toBe(404)
  expect((await call("run.create", {}, { body: {} })).status).toBe(400)

  // Every documented operation was answered. The 200 of a repeated integration request is not exercised here.
  expect([...new Set([...checked].map((entry) => entry.split(" ")[0]!))].toSorted()).toEqual(
    operations.map((entry) => entry.operation.operationId).toSorted(),
  )
})

const committed = () => Bun.file(path.join(import.meta.dir, "../../../docs/openapi.json")).json()
const served = (headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  fetch(`${origin}${Api.routes.apiDocument.get.path}`, { headers })

test("the committed document is the generated one (regenerate with `bun run --cwd apps/server openapi write`)", async () => {
  expect(await committed()).toEqual(JSON.parse(JSON.stringify(document)))
})

test("a signed-in caller reads the document, with the configured origin as its server", async () => {
  expect((await served({})).status).toBe(401)
  const spoofed = await served({ authorization: `Bearer ${token}`, "x-forwarded-host": "internal.example.test" })
  expect(spoofed.status).toBe(200)
  const { servers, ...rest } = (await spoofed.json()) as typeof document
  expect(servers).toEqual([{ url: "https://duck.example.test" }])
  const { servers: _, ...stored } = await committed()
  expect(rest).toEqual(stored)
})

test("without a configured origin the server address is relative, whatever the request names", async () => {
  const app = Server.create({ ...application, publicOrigin: undefined })
  const response = await app.request("http://localhost/api/openapi.json", {
    headers: { authorization: `Bearer ${token}`, host: "localhost", "x-forwarded-host": "internal.example.test" },
  })
  expect(((await response.json()) as typeof document).servers).toEqual([{ url: "/" }])
})

test("the committed document names no host", async () => {
  const text = JSON.stringify(await committed())
  expect(text).not.toMatch(/https?:\/\/|localhost|127\.0\.0\.1|\.internal\b|\.local\b/)
})

test("a retiring public route is marked and answers with a Deprecation header", async () => {
  const route: ApiDocument.Route = Api.routes.agent.list
  const list = () => fetch(`${origin}/api/agents`, { headers: { authorization: `Bearer ${token}` } })
  expect((await list()).headers.has("deprecation")).toBe(false)
  route.deprecated = { since: "2026-12-01" }
  try {
    expect((await list()).headers.get("deprecation")).toBe(`@${Date.UTC(2026, 11, 1) / 1000}`)
    expect((PublicApi.document().paths["/api/agents"] as { get: object }).get).toMatchObject({ deprecated: true })
  } finally {
    delete route.deprecated
  }
})

test("a client generated from the served document starts a run and reads its result", async () => {
  await using directory = await tmpProject()
  const output = path.join(directory.directory, "client")
  await generateApi({
    spec: await (await served()).json(),
    output,
    fileName: "client.ts",
    httpClientType: "fetch",
    silent: true,
  })
  const { Api: Client } = await import(path.join(output, "client.ts"))
  const { api } = new Client({
    baseUrl: origin,
    securityWorker: () => ({ headers: { authorization: `Bearer ${token}` } }),
  })

  const started = (await api.runCreate({ task: "Say hello" })).data
  let run = (await api.runGet(started.id)).data
  while (run.status === "running") {
    await Bun.sleep(10)
    run = (await api.runGet(started.id)).data
  }
  expect(run).toMatchObject({ status: "completed", answer: "Hello from the run." })
})
