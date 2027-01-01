/**
 * AGE-129: shared projects. Every route that reads a conversation, run or file is asked by a member, by a former member
 * who had started the conversation, and by an outsider.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { MemoryStore } from "@xone/builder/memory-store"
import { ProjectStore } from "@xone/builder/project-store"
import { PostgresProjectStore } from "@xone/builder/project-store/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"

import { tmpDatabase, url as postgres } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

if (!postgres) console.log("Skipping the PostgreSQL project tests: XONE_TEST_DATABASE_URL is not set")

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const adapters = {
  memory: async () => ({ runs: Store.memory(), projects: ProjectStore.memory() }),
  postgres: async () => {
    const database = await tmpDatabase()
    const runs = await PostgresStore.open(database.url)
    const projects = await PostgresProjectStore.open(database.url)
    cleanup.push(
      () => database[Symbol.asyncDispose](),
      () => Promise.all([runs.close(), projects.close()]),
    )
    return { runs, projects }
  },
}

/** What each request asked the model with, to see which memories a run was given. */
const prompts: string[] = []

/** A task that starts with `ask` makes the agent ask a question; anything else is answered. */
const model: Model.Info = {
  id: "by-task",
  generate(request, ...rest) {
    prompts.push(JSON.stringify(request))
    const last = request.messages.at(-1)
    const task = String(request.messages.findLast((message) => message.role === "user")?.content)
    const reply: ScriptedModel.Reply =
      last?.role !== "tool" && task.startsWith("ask")
        ? { calls: [{ name: "ask_user", arguments: { question: "SECRET-QUESTION?" } }] }
        : { text: `You said: ${task}` }
    return ScriptedModel.create([reply]).model.generate(request, ...rest)
  },
}

async function world(adapter: keyof typeof adapters) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-project-"))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const memoryStore = MemoryStore.memory()
  const stores = await adapters[adapter]()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    ...stores,
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    memoryStore,
    files,
    artifacts: Artifacts.create({
      store: ArtifactStore.memory(),
      files,
      writes: true,
      sessionOf: async (runID) => (await stores.runs.get(runID))?.sessionID,
    }),
    model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => application.builder.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const person = (name: string) => userSession(url, identity, { email: `${name}@example.test`, name })
  const [owner, member, former, outsider] = await Promise.all(["olive", "mia", "finn", "otto"].map(person))
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "helper",
      description: "Helps.",
      prompt: "Help.",
      memory: { scope: "user", shared: { access: "none" } },
    }),
  )
  const call = async (who: { token: string }, method: string, target: string, body?: unknown) => {
    const response = await fetch(`${url}${target}`, {
      method,
      headers: { authorization: `Bearer ${who.token}`, "content-type": "application/json" },
      ...(method === "GET" || method === "DELETE" ? {} : { body: JSON.stringify(body ?? {}) }),
      signal: AbortSignal.timeout(5000),
    })
    // A stream is read to its end only when it is refused; an allowed one is let go.
    const stream = response.headers.get("content-type")?.includes("event-stream")
    const text = stream ? "" : await response.text()
    if (stream) await response.body?.cancel()
    return { status: response.status, text }
  }
  const finished = async (who: typeof owner, runID: string, status = "completed") => {
    for (let attempt = 0; attempt < 500; attempt++) {
      const run = await who!.client.run.get(runID)
      if (run.status !== "running" || status === "running") return run
      await Bun.sleep(10)
    }
    throw new Error("The run did not finish")
  }
  return {
    url,
    admin,
    agent,
    call,
    finished,
    memoryStore,
    app: application.builder,
    artifacts: application.artifacts,
    owner: owner!,
    member: member!,
    former: former!,
    outsider: outsider!,
  }
}

/**
 * A project of the owner with two members. One of them starts a conversation with a file, a finished turn and an open
 * question, and then leaves the project.
 */
async function shared(adapter: keyof typeof adapters) {
  const w = await world(adapter)
  const project = await w.owner.client.project.create({ name: "Launch", agentIDs: [w.agent.id] })
  await w.owner.client.project.addMember(project.id, { email: w.member.account.email })
  await w.owner.client.project.addMember(project.id, { email: w.former.account.email })
  const conversation = await w.former.client.project.startConversation(project.id, { agentID: w.agent.id })
  const file = await w.former.client.session.upload(
    conversation.id,
    new File(["SECRET-FILE"], "plan.txt", { type: "text/plain" }),
    "plan.txt",
  )
  const first = await w.former.client.run.create({ task: "SECRET-TASK", sessionID: conversation.id })
  await w.finished(w.former, first.id)
  const written = await w.artifacts.write(
    { filename: "result.txt", content: "SECRET-RESULT" },
    { runID: first.id, step: 0, callID: "call-1" },
  )
  const asking = await w.former.client.run.create({ task: "ask SECRET-TASK", sessionID: conversation.id })
  let waitID = ""
  for (let attempt = 0; attempt < 500 && !waitID; attempt++) {
    waitID = (await w.former.client.wait.list())[0]?.id ?? ""
    await Bun.sleep(10)
  }
  const ids = {
    sessionID: conversation.id,
    runID: first.id,
    waitID,
    requestID: waitID,
    artifactID: written.id,
    writeID: "x",
    scoreID: "x",
    agentID: w.agent.id,
  }
  return { ...w, project, conversation, file, first, asking, waitID, ids }
}

const ROUTES = Object.entries(Api.routes).flatMap(([group, routes]) =>
  Object.entries(routes as Record<string, { method: string; path: string }>).map(([name, route]) => ({
    key: `${group}.${name}`,
    group,
    ...route,
  })),
)

/** Routes that name a conversation, a run or a request of one in their path. */
const NAMED = ROUTES.filter(
  (route) =>
    /:(sessionID|runID|waitID|requestID)\b/.test(route.path) &&
    !["auth", "agentTest", "oauth", "integration"].includes(route.group),
)

/** What a member who did not start the conversation may read. The rest stays with the person it is about. */
const MEMBER_READS = new Set([
  "session.get",
  "session.tasks",
  "run.get",
  "run.artifacts",
  "run.download",
  "run.events",
  "run.agUi",
])

const target = (route: { path: string }, values: Record<string, string>) =>
  route.path.replace(/:(\w+)/g, (_, name: string) => values[name] ?? "x")

const fresh = () => ({
  sessionID: Id.create("session"),
  runID: Id.create("run"),
  waitID: Id.create("wait"),
  requestID: Id.create("wait"),
})

const blank = (text: string, values: Record<string, string>) =>
  Object.entries(values)
    .filter(([name]) => ["sessionID", "runID", "waitID", "requestID"].includes(name))
    .reduce((out, [, id]) => out.replaceAll(id, "ID"), text)
    .replace(/req_\w+/g, "REQ")

for (const adapter of Object.keys(adapters) as (keyof typeof adapters)[]) {
  describe.skipIf(adapter === "postgres" && !postgres)(`shared projects (${adapter})`, () => {
    test("every path route answers an outsider and a former member as for nothing, and a member only reads", async () => {
      const w = await shared(adapter)
      await w.owner.client.project.removeMember(w.project.id, w.former.account.id)
      expect(NAMED.length).toBeGreaterThan(20)

      for (const route of NAMED) {
        for (const [who, person] of [
          ["outsider", w.outsider],
          ["former", w.former],
        ] as const) {
          const missing = { ...w.ids, ...fresh() }
          const real = await w.call(person, route.method, target(route, w.ids))
          const none = await w.call(person, route.method, target(route, missing))
          expect({ who, route: route.key, status: real.status, body: blank(real.text, w.ids) }).toEqual({
            who,
            route: route.key,
            status: none.status,
            body: blank(none.text, missing),
          })
          expect(real.text).not.toContain("SECRET")
        }

        const member = await w.call(w.member, route.method, target(route, w.ids))
        if (MEMBER_READS.has(route.key))
          expect({ route: route.key, status: member.status }).toMatchObject({ status: 200 })
        // Writing to another's conversation is refused; only a branch, which is the member's own copy, is not.
        else if (route.method !== "GET" && route.key !== "session.branch")
          expect({ route: route.key, refused: member.status >= 400 }).toEqual({ route: route.key, refused: true })
        else if (route.method === "GET" && route.group !== "wait")
          expect({ route: route.key, leaked: member.status === 200 && member.text.includes("SECRET") }).toEqual({
            route: route.key,
            leaked: false,
          })
      }
      // The owner still reads the conversation of the person who left.
      expect((await w.owner.client.session.get(w.conversation.id)).runs).toHaveLength(2)
    })

    test("every list leaves out what a former member and an outsider may not read", async () => {
      const w = await shared(adapter)
      const lists = [
        "/api/sessions",
        "/api/runs",
        "/api/search?q=SECRET",
        "/api/search?q=plan",
        "/api/artifacts",
        "/api/waits",
        "/api/inbox",
        `/api/agents/${w.agent.id}/scores`,
        `/api/projects`,
      ]
      // Before leaving, the former member sees their conversation in them.
      expect((await w.call(w.former, "GET", "/api/sessions")).text).toContain(w.conversation.id)
      expect((await w.call(w.former, "GET", "/api/runs")).text).toContain(w.first.id)
      expect((await w.call(w.former, "GET", "/api/waits")).text).toContain("SECRET-QUESTION")
      await w.owner.client.project.removeMember(w.project.id, w.former.account.id)

      for (const person of [w.former, w.outsider])
        for (const list of lists) {
          const { status, text } = await w.call(person, "GET", list)
          expect(status).toBeLessThan(500)
          expect({ list, text }).not.toMatchObject({
            text: expect.stringMatching(
              new RegExp(`SECRET|${w.conversation.id}|${w.first.id}|plan\\.txt|result\\.txt`),
            ),
          })
        }
      for (const person of [w.former, w.outsider])
        for (const path of ["", "/conversations", "/files"])
          expect((await w.call(person, "GET", `/api/projects/${w.project.id}${path}`)).status).toBe(404)
    })

    test("members see the project's conversations and files; only who started one adds to it", async () => {
      const w = await shared(adapter)
      expect(await w.member.client.project.conversations(w.project.id)).toMatchObject([
        { id: w.conversation.id, startedBy: "finn" },
      ])
      expect((await w.member.client.project.files(w.project.id)).map((file) => file.filename)).toEqual([
        "plan.txt",
        "result.txt",
      ])
      await expect(w.member.client.run.create({ task: "more", sessionID: w.conversation.id })).rejects.toThrow()

      // A member's own version of a turn is theirs, and stays in the project.
      await w.former.client.run.cancel(w.asking.id)
      await w.finished(w.former, w.asking.id)
      const branch = await w.member.client.session.branch(w.conversation.id, { runID: w.first.id, task: "mine" })
      expect((await w.owner.client.project.conversations(w.project.id)).map((entry) => entry.id)).toContain(
        branch.session!.id,
      )
      await expect(w.outsider.client.session.get(branch.session!.id)).rejects.toThrow()
    })

    test("a private conversation stays private, and what it taught stays out of the project", async () => {
      const w = await world(adapter)
      const own = await w.owner.client.session.create({ agentID: w.agent.id })
      const run = await w.owner.client.run.create({ task: "PRIVATE-TASK", sessionID: own.id })
      await w.finished(w.owner, run.id)
      await w.memoryStore.save(`user:${w.owner.account.id}`, "PRIVATE-MEMORY is the budget")

      const project = await w.owner.client.project.create({ name: "Launch" })
      await w.owner.client.project.addMember(project.id, { email: w.member.account.email })
      expect(await w.member.client.project.conversations(project.id)).toEqual([])
      await expect(w.member.client.session.get(own.id)).rejects.toThrow()
      await expect(w.member.client.run.get(run.id)).rejects.toThrow()

      const here = await w.owner.client.project.startConversation(project.id, { agentID: w.agent.id })
      prompts.length = 0
      await w.finished(w.owner, (await w.owner.client.run.create({ task: "budget", sessionID: here.id })).id)
      expect(prompts.join()).not.toContain("PRIVATE-MEMORY")
      prompts.length = 0
      await w.finished(w.owner, (await w.owner.client.run.create({ task: "budget", sessionID: own.id })).id)
      expect(prompts.join()).toContain("PRIVATE-MEMORY")
    })

    test("rules for joining, leaving and closing", async () => {
      const w = await world(adapter)
      const project = await w.owner.client.project.create({ name: "Launch" })
      await w.owner.client.project.addMember(project.id, { email: w.member.account.email })
      // Only owners add people, and nobody adds themself.
      await expect(w.member.client.project.addMember(project.id, { email: w.former.account.email })).rejects.toThrow()
      await expect(
        w.outsider.client.project.addMember(project.id, { email: w.outsider.account.email }),
      ).rejects.toThrow()
      await expect(w.owner.client.project.addMember(project.id, { email: "nobody@example.test" })).rejects.toThrow()
      // The last owner stays.
      await expect(w.owner.client.project.removeMember(project.id, w.owner.account.id)).rejects.toThrow()
      await expect(w.member.client.project.removeMember(project.id, w.owner.account.id)).rejects.toThrow()

      const conversation = await w.member.client.project.startConversation(project.id, { agentID: w.agent.id })
      const run = await w.member.client.run.create({ task: "hello", sessionID: conversation.id })
      await w.finished(w.member, run.id)
      expect((await w.owner.client.project.close(project.id)).closedAt).not.toBeNull()

      expect((await w.member.client.session.get(conversation.id)).runs).toHaveLength(1)
      await expect(w.member.client.run.create({ task: "more", sessionID: conversation.id })).rejects.toThrow()
      await expect(w.member.client.session.update(conversation.id, { title: "x" })).rejects.toThrow()
      await expect(w.member.client.session.remove(conversation.id)).rejects.toThrow()
      await expect(w.member.client.project.startConversation(project.id, { agentID: w.agent.id })).rejects.toThrow()
      await expect(w.owner.client.project.addMember(project.id, { email: w.former.account.email })).rejects.toThrow()
      // Leaving stays possible.
      await w.member.client.project.removeMember(project.id, w.member.account.id)
      await expect(w.member.client.session.get(conversation.id)).rejects.toThrow()
    })
  })
}
