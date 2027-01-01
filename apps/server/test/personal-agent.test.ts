/** AGE-94 and AGE-106: who may make a personal agent, and that it stays its owner's alone. */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { Access } from "@xone/builder/access"
import { AgentGrantStore } from "@xone/builder/agent-grant-store"
import { PostgresAgentGrantStore } from "@xone/builder/agent-grant-store/postgres"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { PostgresAgentRecordStore } from "@xone/builder/agent-record-store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { AuditStore } from "@xone/builder/audit-store"
import { PostgresAuditStore } from "@xone/builder/audit-store/postgres"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { SecretStore } from "@xone/builder/secret-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { WorkspaceStore } from "@xone/builder/workspace-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"

import { tmpDatabase, url as databaseURL } from "../../../packages/agent/test/lib/postgres"
import { runnable } from "../src/mcp/server"
import { PersonalGuard } from "../src/personal-guard"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).toReversed()) await stop()
})

async function memoryStores() {
  return {
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    agentGrants: AgentGrantStore.memory(),
    registry: RegistryStore.memory(),
    audit: AuditStore.memory(),
    runs: Store.memory(),
    workspaceStore: WorkspaceStore.memory(),
    triggers: TriggerStore.memory(),
  }
}

async function postgresStores() {
  const database = await tmpDatabase()
  const sql = Database.open(database.url)
  cleanup.push(
    () => database[Symbol.asyncDispose](),
    () => sql.close(),
  )
  await Migrations.applyAll(
    sql,
    [
      PostgresStore,
      PostgresAgentStore,
      PostgresAgentRecordStore,
      PostgresAgentGrantStore,
      PostgresRegistryStore,
      PostgresAuditStore,
    ].map((adapter) => adapter.migration),
  )
  return {
    ...(await memoryStores()),
    agents: PostgresAgentStore.connect(sql),
    agentRecords: PostgresAgentRecordStore.connect(sql),
    agentGrants: PostgresAgentGrantStore.connect(sql),
    registry: PostgresRegistryStore.connect(sql),
    audit: PostgresAuditStore.connect(sql),
    runs: PostgresStore.connect(sql),
  }
}

type Stores = Awaited<ReturnType<typeof memoryStores>>

async function serve(stores: Stores, identity = IdentityStore.memory()) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-personal-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    ...stores,
    secretStore: SecretStore.memory(),
    identity,
    listAccounts: async () =>
      (await identity.listUsers()).map(({ id, email, name, role, disabled }) => ({ id, email, name, role, disabled })),
    activeUser: async (id) => {
      const account = await identity.user(id)
      return account && !account.disabled ? account : undefined
    },
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: ScriptedModel.create(Array.from({ length: 20 }, () => ({ text: "Done." }))).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => application.builder.close(),
    () => server.stop(true),
  )
  return { url: server.url.origin, identity, app: application.builder, stores }
}

const NAME = "Zebra secret helper"
const PROMPT = "PROMPT-SECRET"
const TASK = "TASK-SECRET"

async function world(stores: Stores, isolated: boolean) {
  const ctx = await serve(stores)
  const admin = await adminSession(ctx.url, ctx.identity)
  const person = (name: string) =>
    userSession(ctx.url, ctx.identity, { email: `${name}@example.test`, name, role: "contributor" })
  const ada = await person("ada")
  const bob = await person("bob")
  if (isolated) {
    const settings = await admin.client.settings.get()
    await admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
  }
  const workspace = (await admin.client.workspace.list())[0]!
  await admin.client.workspace.setMembers(workspace.id, {
    members: [
      { userID: admin.account.id, role: "admin" },
      { userID: ada.account.id, role: "viewer" },
      { userID: bob.account.id, role: "viewer" },
    ],
  })
  const team = await admin.client.workspace.createTeam(workspace.id, { name: "Pilot" })
  const join = (...userIDs: string[]) =>
    admin.client.team.update(team.id, {
      members: userIDs.map((userID) => ({ userID: Id.User.parse(userID), role: "member" as const })),
    })
  const allow = async (teams: string[]) => {
    const settings = await admin.client.settings.get()
    await admin.client.settings.update({ ...settings, personalAgents: { teams: teams.map((id) => Id.Team.parse(id)) } })
  }
  const actorOf = async (userID: string) => Access.actor((await ctx.identity.user(userID))!)
  const make = async (userID: string, name = NAME) =>
    ctx.app.agents.createPersonal(
      AgentSpec.Input.parse({ name, prompt: PROMPT, description: "Helps" }),
      await actorOf(userID),
    )
  return { ...ctx, admin, ada, bob, workspace, team, join, allow, actorOf, make }
}

type World = Awaited<ReturnType<typeof world>>

const specOf = async (saved: ReturnType<World["make"]>) => {
  const result = await saved
  if (!("spec" in result)) throw new Error(JSON.stringify(result))
  return result.spec
}

/** What a personal agent route decision means, for every route. A new route fails the test until it is listed. */
const DECISIONS = {
  /** Names an agent, session, run or wait in its path: someone else's answers like an ID that does not exist. */
  path: {
    agent: `requestAccess personalDefinition get update draft preview saveDraft publish promote releasePolicy
      setReleasePolicy removeReleasePolicy compareReleases releaseReports releaseHistory versions version evidence diff deprecate
      maintainers changes openChange change updateChange submitChange approveChange rejectChange rebaseChange remove
      scores scoreRuns scoreLabels evaluations export record updateRecord actsAsRecord confirmRecord tierRecord
      pauseRecord resumeRecord suspendRecord liftRecord shutdownRecord handOverRecord exposureRecord grants grant revokeGrant`,
    agentMemory: "list create update remove stats",
    promotion: "preview submit",
    agentTest: "examples removeExample generate list create get update remove run runs getRun",
    trigger: "list create update remove rotate",
    agentKey: "list create revoke",
    integration: "list create revoke",
    run: `get artifacts download events agUi agUiRun cancel audit auditExport writes review input scores labelScore
      evaluations feedback exampleDraft shareExample appView appCall`,
    session: "get update tasks saveTasks remove branch upload",
    wait: "get reply",
    permission: "reply",
    a2a: "card rpc",
    autonomy: "status graduate grant revoke report",
    portfolio: "costs",
  },
  /** Only ever the caller's own: someone else's answers like an ID that does not exist. */
  own: { personalAgent: "get update remove schedules createSchedule updateSchedule removeSchedule" },
  /** Returns agents, runs or their names without naming one: checked below for what it lets out. */
  filtered: {
    agent: "list directory accessRequests specs records registry tierObserve releaseObserve",
    approval: "list get approve reject",
    // Run facts hold identifiers, fixed words, counts and times only, so a personal agent's are listed too.
    audit: "toolboxCalls config stream runs",
    promotion: "list get update test withdraw decide",
    registry: "usage",
    // Leaves personal agents out: they are never a team's.
    teamView: "led get review",
    toolbox: "get",
    catalog: "tools",
    usage: "get",
    spend: "get",
    artifact: "list link download",
    run: "list",
    search: "query",
    session: "list",
    wait: "list",
    inbox: "list count get read",
    permission: "list rules forget",
    memory: "list export",
    channel: "list",
    review: "queue",
    portfolio: "get",
    project: "list get close addMember removeMember conversations files",
    mcp: "post stream remove",
  },
  /** Takes the agent in the body: refused by the same rights, checked in the tests above and below. */
  body: {
    project: "create update startConversation",
    agent: "create createDraft import suggest",
    run: "create",
    session: "create",
    channel: "create",
    trigger: "webhook",
    integration: "status",
    channelEvents: "",
    evaluationConsent: "put",
    // Copies an agent's definition, through the export that refuses someone else's personal agent.
    agentTemplate: "create",
  },
  /** Knows nothing about agents. */
  none: {
    // Lists and makes only the caller's own.
    personalAgent: "list resources suggest create",
    health: "get",
    jobRequest: "create list get",
    apiDocument: "get",
    auth: `me login logout sessions revokeSession revokeOtherSessions password reauth mfaEnroll mfaConfirm mfaDisable
      mfaVerify passkeys passkeyRegisterOptions passkeyRegister passkeyRemove passkeySignInOptions passkeySignIn
      passkeyMfaOptions passkeyMfaVerify ssoProviders ssoStart ssoCallback identities unlinkIdentity forgotPassword
      acceptInvite acceptReset`,
    token: "list create revoke",
    oauth: "request decide grants removeGrant token revoke",
    oauthClient: "list create remove",
    oauthMetadata: "resource resourceRoot server",
    user: "list invite update resetLink remove service",
    workspace: `list create get update archive members setMembers invite teams createTeam secrets putSecret
      removeSecret`,
    team: "get update",
    runAs: "list grant revoke",
    secret: "list put remove",
    keyring: "status rewrap",
    connection: "list create get update remove oauthStart oauthCallback",
    memory: "approve discard preferences updatePreferences update purge versions remove",
    knowledge: `list create search reindex preview index get update remove documents upload promote download
      documentText removeDocument retryIndexing`,
    agent: "personalRights recordPeople",
    channel: "disable enable senders addSender removeSender events",
    provider: "list create get update remove",
    catalog: "categories",
    marketplace: "list get add custom",
    toolbox: `apps appResource list create update remove validate test testSource syncMcp publish versions version
      diff deprecate yank
      undeprecate rollback import sync importManifest export submit reviews approve reject changes openChange change
      updateChange runChecks submitChange approveChange rejectChange rebaseChange maintainers fork`,
    audit: "auth",
    registry: `list items create get update versions version publish deprecate releases diff checks promote
      getLabelGate labelGate maintainers changes openChange change updateChange submitChange approveChange rejectChange
      rebaseChange remove testGuardrail categories upload download fileText removeFile export import`,
    plugin: "preview apply export",
    settings: "get update ceiling setCeiling preferences updatePreferences",
    evaluationConsent: "get",
    // A template is its own copy and names no agent.
    agentTemplate: "list remove draft",
    // The company directory sends people and groups, never agents.
    directorySync: "status createCredential revokeCredential mapGroup",
    scim: `config resourceTypes schemas users createUser user replaceUser patchUser removeUser groups createGroup group
      replaceGroup patchGroup removeGroup`,
    // Agents kept in other tools, typed in by an admin: none is one of ours.
    externalAgent: "list create import update remove",
    // Counts and holds name no agent. The one admin who placed a legal hold may read the chats it kept, personal
    // agents' included, and every such read is audited.
    retention: "get preview apply holds placeHold releaseHold held heldFile memoryRule",
  },
} satisfies Record<string, Record<string, string>>

const decided = (group: Record<string, string>) =>
  Object.entries(group).flatMap(([name, routes]) =>
    routes.split(/\s+/).flatMap((route) => (route ? [`${name}.${route}`] : [])),
  )

const ROUTES = Object.entries(Api.routes).flatMap(([group, routes]) =>
  Object.entries(routes as Record<string, { method: string; path: string }>).map(([name, route]) => ({
    key: `${group}.${name}`,
    ...route,
  })),
)

/** Lists an admin may read names in: the registry and the money reports. */
const ADMIN_MAY_NAME = new Set(["agent.records", "agent.registry", "usage.get", "spend.get"])

test("every route has a decision about personal agents", () => {
  const all = Object.values(DECISIONS).flatMap(decided)
  expect(all.toSorted()).toEqual(ROUTES.map((route) => route.key).toSorted())
  // Whatever names a resource in its path must be decided as such, so the guard is what answers it.
  const named = ROUTES.filter((route) => {
    const params = Object.fromEntries([...route.path.matchAll(/:(\w+)/g)].map((match) => [match[1]!, "x"]))
    return PersonalGuard.resources(route.key, params).length > 0
  }).map((route) => route.key)
  expect([...decided(DECISIONS.path), ...decided(DECISIONS.own)].toSorted()).toEqual(named.toSorted())
})

test("another server process follows a change of the setting on its next request", async () => {
  const stores = await memoryStores()
  const w = await world(stores, false)
  const other = await serve(stores, w.identity)
  await w.join(w.ada.account.id)
  await w.allow([w.team.id])
  expect(await other.app.personalAgents.rights(w.ada.account.id)).toMatchObject({ create: true })
  await w.allow([])
  expect(await other.app.personalAgents.rights(w.ada.account.id)).toMatchObject({ create: false })
})

test("keys and schedules of a personal agent need the right, and stop with it", async () => {
  const w = await world(await memoryStores(), false)
  // Only admins reach these routes today, so the owner here is one.
  const owner = w.admin.account.id
  await w.join(owner)
  await w.allow([w.team.id])
  const agent = await specOf(w.make(owner))
  const trigger = {
    kind: "cron" as const,
    name: "Daily",
    schedule: "* * * * *",
    runAs: owner,
    enabled: true,
    taskTemplate: TASK,
  }
  const made = await w.admin.client.trigger.create(agent.id, trigger)
  const key = await w.admin.client.agentKey.create(agent.id, { name: "script" })
  await expect(w.admin.client.agentKey.create(agent.id, { name: "other", runAs: w.ada.account.id })).rejects.toThrow()
  expect(await w.app.agentKeys.authenticate(key.key)).toMatchObject({ agentID: agent.id })

  await w.join()
  await expect(w.admin.client.trigger.create(agent.id, trigger)).rejects.toMatchObject({ status: 403 })
  await expect(w.admin.client.agentKey.create(agent.id, { name: "late" })).rejects.toMatchObject({ status: 403 })
  expect(await w.app.agentKeys.authenticate(key.key)).toBeUndefined()
  const due = await w.app.triggers.runDue(new Date(Date.now() + 120_000))
  expect(due.started).toEqual([])
  expect(due.failed).toMatchObject([{ triggerID: made.trigger.id }])
  // Switching it off needs no right.
  await w.admin.client.trigger.update(agent.id, made.trigger.id, { ...trigger, enabled: false })
})

const caller = (actor: Auth.Actor) => ({ actor }) as Parameters<typeof runnable>[1]

const STORES = [["memory", memoryStores], ...(databaseURL ? [["PostgreSQL", postgresStores] as const] : [])] as const

test.each(STORES)(
  "personal agents on %s are off until an admin names a team, and the right follows at once",
  async (_, stores) => {
    const w = await world(await stores(), false)
    await w.join(w.ada.account.id)
    expect(await w.ada.client.agent.personalRights()).toMatchObject({ create: false, submit: false, schedule: false })
    expect((await w.ada.client.agent.personalRights()).message).toContain("An admin can add your team")
    await expect(w.make(w.ada.account.id)).rejects.toThrow("switched off")

    await w.allow([w.team.id])
    expect(await w.ada.client.agent.personalRights()).toEqual({
      create: true,
      submit: true,
      schedule: true,
      teams: [{ id: w.team.id, name: w.team.name }],
    })
    expect(await w.bob.client.agent.personalRights()).toMatchObject({ create: false })
    await expect(w.make(w.bob.account.id)).rejects.toThrow("switched off")
    await specOf(w.make(w.ada.account.id))

    await w.join()
    await expect(w.make(w.ada.account.id, "Second")).rejects.toThrow("switched off")

    await w.allow([])
    const changes = (await w.admin.client.audit.config({ type: "config.personal_agents.changed" })).items
    expect(changes.map((entry) => entry.change)).toEqual([
      { before: { teams: [w.team.id] }, after: { teams: [] } },
      { before: { teams: [] }, after: { teams: [w.team.id] } },
    ])
    const settings = await w.admin.client.settings.get()
    await expect(
      w.admin.client.settings.update({ ...settings, personalAgents: { teams: [Id.Team.parse(Id.create("team"))] } }),
    ).rejects.toMatchObject({ status: 400 })
  },
)

describe.each(STORES.flatMap(([name, stores]) => [false, true].map((isolated) => ({ name, stores, isolated }))))(
  "privacy on $name, isolation $isolated",
  ({ stores, isolated }) => {
    async function personal() {
      const w = await world(await stores(), isolated)
      await w.join(w.ada.account.id, w.bob.account.id)
      await w.allow([w.team.id])
      const agent = await specOf(w.make(w.ada.account.id))
      const session = await w.ada.client.session.create({ agentID: agent.id })
      const run = await w.ada.client.run.create({ task: TASK, agentID: agent.id, sessionID: session.id })
      await w.ada.client.run.events(run.id, { onEvent: () => {} })
      return { ...w, agent, run, sessionID: session.id }
    }

    test("nobody but the owner can read, run, search for or guess it", async () => {
      const w = await personal()
      expect((await w.ada.client.agent.list()).map((entry) => entry.id)).toContain(w.agent.id)
      expect((await w.ada.client.agent.get(w.agent.id)).spec.name).toBe(NAME)
      expect((await w.ada.client.run.get(w.run.id)).id).toBe(w.run.id)

      const params: Record<string, string> = {
        agentID: w.agent.id,
        sessionID: w.sessionID,
        runID: w.run.id,
        waitID: Id.create("wait"),
        requestID: Id.create("wait"),
      }
      const fresh: Record<string, string> = {
        agentID: Id.agent(),
        sessionID: Id.create("session"),
        runID: Id.create("run"),
        waitID: Id.create("wait"),
        requestID: Id.create("wait"),
      }
      const call = async (token: string, route: (typeof ROUTES)[number], values: Record<string, string>) => {
        const target = route.path.replace(/:(\w+)/g, (_, name: string) => values[name] ?? "1")
        const response = await fetch(`${w.url}${target}`, {
          method: route.method,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          ...(route.method === "GET" ? {} : { body: "{}" }),
          signal: AbortSignal.timeout(5000),
        })
        const text = await response.text()
        return { status: response.status, text }
      }
      const paths = new Set([...decided(DECISIONS.path), ...decided(DECISIONS.own)])
      for (const route of ROUTES.filter((route) => paths.has(route.key))) {
        for (const who of [w.bob, w.admin]) {
          if (who === w.admin && PersonalGuard.ADMIN_ROUTES.has(route.key)) continue
          const real = await call(who.token, route, params)
          const missing = await call(who.token, route, fresh)
          const blank = (text: string, values: Record<string, string>) =>
            Object.values(values)
              .reduce((out, id) => out.replaceAll(id, "ID"), text)
              .replace(/req_\w+/g, "REQ")
          expect({ route: route.key, status: real.status, body: blank(real.text, params) }).toEqual({
            route: route.key,
            status: missing.status,
            body: blank(missing.text, fresh),
          })
        }
      }

      const lists = ROUTES.filter((route) => route.method === "GET" && decided(DECISIONS.filtered).includes(route.key))
        .filter((route) => !route.path.includes(":") && !route.key.startsWith("mcp."))
        .map((route) => (route.key === "search.query" ? { ...route, path: `${route.path}?q=${TASK}` } : route))
      // The owner does see it in these, so an empty answer below means it was left out, not that nothing was asked.
      for (const key of ["agent.list", "run.list", "session.list", "search.query"]) {
        const { text } = await call(
          w.ada.token,
          lists.find((route) => route.key === key)!,
          {},
        )
        expect({ key, seen: [NAME, TASK, w.agent.id].some((value) => text.includes(value)) }).toEqual({
          key,
          seen: true,
        })
      }
      for (const route of lists) {
        for (const who of [w.bob, w.admin]) {
          const { text } = await call(who.token, route, {})
          const named = who === w.admin && ADMIN_MAY_NAME.has(route.key)
          const secrets = [PROMPT, TASK, ...(named ? [] : [NAME]), ...(who === w.bob ? [w.agent.id, w.run.id] : [])]
          expect({ route: route.key, leaked: secrets.filter((secret) => text.includes(secret)) }).toEqual({
            route: route.key,
            leaked: [],
          })
        }
      }

      // Published, so that what follows is refused for being personal and not for being a draft. No actor: no route yet.
      await w.app.agents.publish(w.agent.id, {})
      for (const who of [w.bob, w.admin]) {
        const refused = who.client.run.create({ task: "hi", agentID: w.agent.id })
        await expect(refused).rejects.toThrow()
        await expect(refused).rejects.not.toMatchObject({ message: expect.stringContaining("Zebra") })
        await expect(who.client.session.create({ agentID: w.agent.id })).rejects.not.toMatchObject({
          message: expect.stringContaining("Zebra"),
        })
        const actor = await w.actorOf(who.account.id)
        expect(runnable(w.app, caller(actor)).map((spec) => spec.id)).not.toContain(w.agent.id)
        expect(w.app.grants.mayUse(w.agent.id, actor)).toBe(false)
      }
      // The owner's own client is offered it only through a key made for it.
      const own = caller(await w.actorOf(w.ada.account.id))
      expect(runnable(w.app, own).map((spec) => spec.id)).not.toContain(w.agent.id)
      const keyed = { ...own, agentKey: { id: "key", agentID: w.agent.id } }
      expect(runnable(w.app, keyed).map((spec) => spec.id)).toEqual([w.agent.id])
      // Nothing above changed or removed it.
      expect((await w.ada.client.agent.get(w.agent.id)).spec.name).toBe(NAME)
    })

    test("admins see that it exists, can suspend it, and opening it is recorded", async () => {
      const w = await personal()
      const listed = (await w.admin.client.agent.records()).find((record) => record.agentID === w.agent.id)
      expect(listed).toMatchObject({ scope: "personal", ownerID: w.ada.account.id, name: NAME })
      expect(await w.admin.client.agent.grants(w.agent.id).catch((cause) => cause.status)).toBe(404)

      expect((await w.admin.client.agent.personalDefinition(w.agent.id)).spec.prompt).toBe(PROMPT)
      await expect(w.bob.client.agent.personalDefinition(w.agent.id)).rejects.toMatchObject({ status: 403 })
      await expect(
        w.admin.client.agentTemplate.create({ agentID: w.agent.id, department: "Sales", name: "Copy" }),
      ).rejects.toMatchObject({ status: 403 })
      const opened = (await w.admin.client.audit.config({ type: "config.agent.personal_opened" })).items
      expect(opened).toMatchObject([{ actor: w.admin.account.id, target: w.agent.id }])

      await w.admin.client.agent.suspendRecord(w.agent.id, { reason: "Check", expectedRevision: listed!.revision })
      await expect(w.ada.client.run.create({ task: "again", agentID: w.agent.id })).rejects.toThrow("unavailable")
    })

    test("names are unique per owner, and shared names stay unique", async () => {
      const w = await world(await stores(), isolated)
      await w.join(w.ada.account.id, w.bob.account.id)
      await w.allow([w.team.id])
      await specOf(w.make(w.ada.account.id, "Weekly report"))
      await specOf(w.make(w.bob.account.id, "Weekly report"))
      expect(await w.make(w.ada.account.id, "weekly report")).toMatchObject({ errors: [{ path: ["name"] }] })
      // A shared agent is not blocked by, and learns nothing of, anyone's personal name.
      await w.admin.client.agent.create({ name: "Weekly report", prompt: "Shared." })
      await expect(w.admin.client.agent.create({ name: "Weekly report", prompt: "Twice." })).rejects.toMatchObject({
        status: 400,
      })
    })

    test("it cannot be delegated to, and is paused when its owner is disabled", async () => {
      const w = await personal()
      const shared = w.admin.client.agent.create({ name: "Lead", prompt: "Lead.", subagents: [w.agent.id] })
      await expect(shared).rejects.toMatchObject({ status: 400 })
      await expect(shared).rejects.not.toMatchObject({ message: expect.stringContaining("Zebra") })
      await w.admin.client.user.update(w.ada.account.id, { disabled: true })
      const record = (await w.admin.client.agent.records()).find((entry) => entry.agentID === w.agent.id)
      expect(record).toMatchObject({ state: "paused", ownerID: w.ada.account.id })
    })
  },
)
