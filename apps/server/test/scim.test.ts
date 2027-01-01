/** AGE-96, AGE-109, AGE-116: SCIM 2.0 with the request shapes Okta and Microsoft Entra document. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { DirectoryStore } from "@xone/builder/directory-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"

import { Server } from "../src/server"
import { adminSession, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const PATCH = ["urn:ietf:params:scim:api:messages:2.0:PatchOp"]
const USER = "urn:ietf:params:scim:schemas:core:2.0:User"
const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User"

async function setup(options: { dryRun?: boolean; allowAdmin?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-scim-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    directoryStore: DirectoryStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(Array.from({ length: 8 }, () => ({ text: "Done." }))).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const configure = async (scim: { dryRun: boolean; allowAdmin: boolean }) => {
    const settings = await admin.client.settings.get()
    await admin.client.settings.update({ ...settings, scim })
  }
  await configure({ dryRun: options.dryRun ?? false, allowAdmin: options.allowAdmin ?? false })
  const { token } = await admin.client.directorySync.createCredential()

  const send = async (method: string, target: string, body?: unknown, bearer = token) => {
    const response = await fetch(`${url}/api/scim/v2${target}`, {
      method,
      headers: {
        authorization: `Bearer ${bearer}`,
        ...(body === undefined ? {} : { "content-type": "application/scim+json; charset=utf-8" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    return { status: response.status, body: (text ? JSON.parse(text) : undefined) as any }
  }
  /** What both directories send first: look the person up, then create them. */
  const oktaUser = (email: string, given: string, family: string) => ({
    schemas: [USER],
    userName: email,
    name: { givenName: given, familyName: family },
    emails: [{ primary: true, value: email, type: "work" }],
    displayName: `${given} ${family}`,
    locale: "en-US",
    externalId: `00u-${given}`,
    groups: [],
    password: "never-kept-1234567",
    active: true,
  })
  return { url, identity, admin, app: application.builder, token, send, configure, oktaUser }
}

const replace = (value: unknown, path?: string) => ({
  schemas: PATCH,
  Operations: [{ op: "replace", ...(path ? { path } : {}), value }],
})

test("Okta: look up, create, update, deactivate and reactivate, each repeatable", async () => {
  const ctx = await setup()
  const lookup = `/Users?filter=${encodeURIComponent('userName eq "ada@example.test"')}&startIndex=1&count=100`
  expect((await ctx.send("GET", lookup)).body).toMatchObject({ totalResults: 0, Resources: [] })

  const body = ctx.oktaUser("ada@example.test", "Ada", "Lovelace")
  const created = await ctx.send("POST", "/Users", body)
  expect(created.status).toBe(201)
  expect(created.body).toMatchObject({ userName: "ada@example.test", active: true, externalId: "00u-Ada" })
  expect((await ctx.send("POST", "/Users", body)).body).toMatchObject({ status: "409", scimType: "uniqueness" })
  expect((await ctx.send("GET", lookup)).body).toMatchObject({ totalResults: 1 })
  const id = created.body.id

  const put = { ...body, id, name: { givenName: "Ada", familyName: "King" }, displayName: "Ada King" }
  expect((await ctx.send("PUT", `/Users/${id}`, put)).body).toMatchObject({ displayName: "Ada King" })
  const audited = async () => (await ctx.admin.client.audit.auth()).items.length
  const count = await audited()
  expect((await ctx.send("PUT", `/Users/${id}`, put)).status).toBe(200)
  expect(await audited()).toBe(count)

  const off = replace({ active: false })
  expect((await ctx.send("PATCH", `/Users/${id}`, off)).body).toMatchObject({ active: false })
  const disabled = await audited()
  expect((await ctx.send("PATCH", `/Users/${id}`, off)).body).toMatchObject({ active: false })
  expect(await audited()).toBe(disabled)
  expect((await ctx.send("PATCH", `/Users/${id}`, replace({ active: true }))).body).toMatchObject({ active: true })

  const items = (await ctx.admin.client.audit.auth()).items.filter((item) => item.subject === id)
  expect(items.map((item) => item.type)).toContain("scim.user_created")
  expect(items.filter((item) => item.type === "user.disabled").map((item) => item.actor)).toEqual([
    "directory",
    "directory",
  ])
})

test("Entra: capitalized operations, string booleans, paths and dotted keys", async () => {
  const ctx = await setup()
  const probe = `/Users?filter=${encodeURIComponent('userName eq "4e8c1f0a-probe"')}`
  expect((await ctx.send("GET", probe)).body).toMatchObject({ totalResults: 0 })
  const created = await ctx.send("POST", "/Users", {
    schemas: [USER, ENTERPRISE],
    externalId: "grace",
    userName: "grace@example.test",
    active: true,
    emails: [{ primary: true, type: "work", value: "grace@example.test" }],
    meta: { resourceType: "User" },
    name: { formatted: "Grace Hopper", familyName: "Hopper", givenName: "Grace" },
    roles: [],
    [ENTERPRISE]: { department: "Navy" },
  })
  expect(created.status).toBe(201)
  const id = created.body.id
  const byExternal = `/Users?filter=${encodeURIComponent('externalId eq "grace"')}`
  expect((await ctx.send("GET", byExternal)).body.Resources[0].id).toBe(id)

  const updated = await ctx.send("PATCH", `/Users/${id}`, {
    schemas: PATCH,
    Operations: [
      { op: "Replace", path: 'emails[type eq "work"].value', value: "grace.hopper@example.test" },
      { op: "Replace", path: "name.givenName", value: "Amazing" },
      { op: "Add", path: "displayName", value: "Amazing Grace" },
      { op: "Replace", path: `${ENTERPRISE}:department`, value: "Fleet" },
      { op: "Replace", value: { "name.familyName": "H" } },
    ],
  })
  expect(updated.body).toMatchObject({
    displayName: "Amazing Grace",
    name: { givenName: "Amazing", familyName: "H" },
    emails: [{ value: "grace.hopper@example.test" }],
  })
  const off = await ctx.send("PATCH", `/Users/${id}`, {
    schemas: PATCH,
    Operations: [{ op: "Replace", path: "active", value: "False" }],
  })
  expect(off.body).toMatchObject({ active: false })
  expect((await ctx.send("DELETE", `/Users/${id}`)).status).toBe(204)
  expect((await ctx.send("GET", `/Users/${id}`)).status).toBe(404)
  expect((await ctx.identity.user(id))?.disabled).toBe(true)
})

test("an existing account is adopted once, and admins, hand-disabled and other people's accounts are safe", async () => {
  const ctx = await setup()
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const adopted = await ctx.send("POST", "/Users", ctx.oktaUser("bob@example.test", "Bob", "B"))
  expect(adopted.body.id).toBe(bob.account.id)
  expect((await ctx.identity.listUsers()).filter((user) => user.email === "bob@example.test")).toHaveLength(1)

  const admin = await ctx.send("POST", "/Users", ctx.oktaUser("admin@example.test", "Root", "R"))
  expect(admin.status).toBe(409)

  await userSession(ctx.url, ctx.identity, { email: "eve@example.test", name: "Eve" })
  const moved = await ctx.send(
    "PATCH",
    `/Users/${bob.account.id}`,
    replace("eve@example.test", 'emails[type eq "work"].value'),
  )
  expect(moved.body).toMatchObject({ status: "409", scimType: "uniqueness" })

  // Disabled by an admin: the directory saying active does not bring the account back.
  await ctx.admin.client.user.update(bob.account.id, { disabled: true })
  expect((await ctx.send("PATCH", `/Users/${bob.account.id}`, replace({ active: true }))).body.active).toBe(false)

  // The directory cannot make an admin while nobody allowed it.
  const sneaky = await ctx.send("POST", "/Users", {
    ...ctx.oktaUser("mallory@example.test", "Mallory", "M"),
    roles: [{ value: "admin", primary: true }],
  })
  expect((await ctx.identity.user(sneaky.body.id))?.role).toBe("contributor")
  await ctx.configure({ dryRun: false, allowAdmin: true })
  await ctx.send("PATCH", `/Users/${sneaky.body.id}`, replace([{ value: "admin" }], "roles"))
  expect((await ctx.identity.user(sneaky.body.id))?.role).toBe("admin")
})

test("a disabled person's next request is refused, personal access token included, and the last admin stays", async () => {
  const ctx = await setup({ allowAdmin: true })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const pat = await tokenFor(ctx.url, ada.account.email, ada.password, ["read"])
  const me = (token: string) => fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })
  expect((await me(pat)).status).toBe(200)
  await ctx.send("POST", "/Users", ctx.oktaUser("ada@example.test", "Ada", "L"))
  await ctx.send("PATCH", `/Users/${ada.account.id}`, replace({ active: false }))
  expect((await me(pat)).status).toBe(401)
  await expect(ada.client.auth.me()).rejects.toMatchObject({ status: 401 })

  const root = await ctx.send("POST", "/Users", ctx.oktaUser("admin@example.test", "Root", "R"))
  expect(root.status).toBe(201)
  const refused = await ctx.send("PATCH", `/Users/${root.body.id}`, replace({ active: false }))
  expect(refused.status).toBe(409)
  expect((await ctx.send("DELETE", `/Users/${root.body.id}`)).status).toBe(409)
  expect((await ctx.identity.user(root.body.id))?.disabled).toBe(false)
})

test("the directory credential works only on SCIM, and SCIM takes nothing else; replace and revoke end it", async () => {
  const ctx = await setup()
  const other = await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${ctx.token}` } })
  expect(other.status).toBe(403)
  const pat = await tokenFor(ctx.url, "admin@example.test", "admin-password-123", ["admin"])
  expect((await ctx.send("GET", "/Users", undefined, pat)).status).toBe(401)
  expect((await ctx.send("GET", "/Users", undefined, "xone_scim_wrong")).status).toBe(401)
  expect((await ctx.send("GET", "/ServiceProviderConfig")).body).toMatchObject({ patch: { supported: true } })
  const next = await ctx.admin.client.directorySync.createCredential()
  expect((await ctx.send("GET", "/Users")).status).toBe(401)
  expect((await ctx.send("GET", "/Users", undefined, next.token)).status).toBe(200)
  await ctx.admin.client.directorySync.revokeCredential()
  expect((await ctx.send("GET", "/Users", undefined, next.token)).status).toBe(401)
})

test("a dry run changes nothing and lists the people and agents it would affect", async () => {
  const ctx = await setup({ dryRun: true })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  await ctx.admin.client.agent.create({
    name: "alone",
    prompt: "Alone.",
    ownerID: ada.account.id,
    purpose: "No backup.",
  })
  const before = (await ctx.identity.listUsers()).length
  const held = { ...ctx.oktaUser("ada@example.test", "Ada", "L"), active: false }
  expect((await ctx.send("POST", "/Users", held)).status).toBe(403)
  expect((await ctx.send("POST", "/Users", held)).status).toBe(403)
  expect((await ctx.send("POST", "/Users", ctx.oktaUser("new@example.test", "New", "N"))).status).toBe(403)
  expect((await ctx.identity.listUsers()).length).toBe(before)
  expect((await ctx.identity.user(ada.account.id))?.disabled).toBe(false)
  const status = await ctx.admin.client.directorySync.status()
  expect(status.users).toBe(0)
  expect(status.planned).toHaveLength(2)
  expect(status.planned.find((item) => item.userID === ada.account.id)).toMatchObject({
    action: "link",
    agents: [{ name: "alone", outcome: "pauses" }],
  })
})

test("AGE-116: the user page and SCIM disable with the same result", async () => {
  const outcome = async (disable: (ctx: Awaited<ReturnType<typeof setup>>, id: string) => Promise<unknown>) => {
    const ctx = await setup()
    const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
    const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
    const pat = await tokenFor(ctx.url, ada.account.email, ada.password, ["read"])
    await ctx.send("POST", "/Users", ctx.oktaUser("ada@example.test", "Ada", "L"))
    const owned = { prompt: "Go.", ownerID: ada.account.id, purpose: "Work." }
    const kept = await ctx.admin.client.agent.create({ ...owned, name: "kept", backupOwnerID: bob.account.id })
    const alone = await ctx.admin.client.agent.create({ ...owned, name: "alone" })
    await disable(ctx, ada.account.id)
    const record = async (id: string) => {
      const found = await ctx.admin.client.agent.record(id)
      return { state: found.state, moved: found.ownerID === bob.account.id, reason: found.statusReason }
    }
    return {
      kept: await record(kept.id),
      alone: await record(alone.id),
      disabled: (await ctx.identity.user(ada.account.id))?.disabled,
      sessions: (await ctx.identity.listSessionsForUser(ada.account.id)).length,
      token: (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${pat}` } })).status,
      audit: (await ctx.admin.client.audit.auth()).items
        .filter((item) => item.type === "user.disabled")
        .map((item) => item.reason),
    }
  }
  const byHand = await outcome((ctx, id) => ctx.admin.client.user.update(id, { disabled: true }))
  const bySync = await outcome((ctx, id) => ctx.send("PATCH", `/Users/${id}`, replace({ active: false })))
  expect(bySync).toEqual(byHand)
  expect(byHand).toMatchObject({ kept: { moved: true }, alone: { state: "paused" }, sessions: 0, token: 401 })
})

test("AGE-109: groups give team roles that follow the directory on the next request", async () => {
  const ctx = await setup()
  await ctx.configure({ dryRun: false, allowAdmin: false })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  for (const email of ["ada@example.test", "bob@example.test"])
    await ctx.send("POST", "/Users", ctx.oktaUser(email, email.split("@")[0]!, "X"))
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, workspaces: { ...settings.workspaces, enforce: true } })
  const workspace = (await ctx.admin.client.workspace.list())[0]!
  const team = await ctx.admin.client.workspace.createTeam(workspace.id, { name: "Platform", grant: "viewer" })
  const other = await ctx.admin.client.workspace.createTeam(workspace.id, { name: "Ops", grant: "viewer" })

  // Okta: create empty, then add. Entra looks groups up without members.
  const group = await ctx.send("POST", "/Groups", {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
    displayName: "Builders",
    members: [],
  })
  expect(group.status).toBe(201)
  const ops = await ctx.send("POST", "/Groups", { displayName: "Operators", externalId: "ops-1" })
  const lookup = `/Groups?excludedAttributes=members&filter=${encodeURIComponent('displayName eq "Builders"')}`
  const found = await ctx.send("GET", lookup)
  expect(found.body.totalResults).toBe(1)
  expect(found.body.Resources[0].members).toBeUndefined()

  await ctx.admin.client.directorySync.mapGroup(group.body.id, { mapping: { teamID: team.id, role: "builder" } })
  await ctx.admin.client.directorySync.mapGroup(ops.body.id, { mapping: { teamID: other.id, role: "operator" } })
  const role = async () => (await ada.client.auth.me()).workspaces.find((item) => item.id === workspace.id)?.role
  expect(await role()).toBe("viewer")

  // Added in parts: the second request keeps the first one's member.
  const add = (id: string, op = "add") => ({
    schemas: PATCH,
    Operations: [{ op, path: "members", value: [{ value: id }] }],
  })
  expect((await ctx.send("PATCH", `/Groups/${group.body.id}`, add(ada.account.id))).status).toBe(204)
  await ctx.send("PATCH", `/Groups/${group.body.id}`, add(bob.account.id, "Add"))
  await ctx.send("PATCH", `/Groups/${group.body.id}`, add(bob.account.id, "Add"))
  expect((await ctx.send("GET", `/Groups/${group.body.id}`)).body.members).toHaveLength(2)
  expect(await role()).toBe("builder")

  await ctx.send("PATCH", `/Groups/${ops.body.id}`, add(ada.account.id))
  expect(await role()).toBe("operator")
  await ctx.send("PATCH", `/Groups/${ops.body.id}`, {
    schemas: PATCH,
    Operations: [{ op: "remove", path: `members[value eq "${ada.account.id}"]` }],
  })
  expect(await role()).toBe("builder")

  // Marked, and not editable by hand. Hand-made members are kept beside them.
  const detail = await ctx.admin.client.team.get(team.id)
  expect(detail.members.every((member) => member.directory)).toBe(true)
  await expect(ctx.admin.client.team.update(team.id, { members: [] })).rejects.toMatchObject({ status: 403 })
  await ctx.admin.client.team.update(other.id, { members: [{ userID: ada.account.id, role: "member" }] })
  await ctx.send("PATCH", `/Groups/${ops.body.id}`, add(ada.account.id))
  // Entra's older removal shape, then removing the group.
  await ctx.send("PATCH", `/Groups/${ops.body.id}`, add(ada.account.id, "Remove"))
  expect((await ctx.admin.client.team.get(other.id)).members).toMatchObject([{ userID: ada.account.id }])
  expect((await ctx.send("DELETE", `/Groups/${group.body.id}`)).status).toBe(204)
  expect(await role()).toBe("viewer")
  expect((await ctx.admin.client.team.get(team.id)).name).toBe("Platform")

  await expect(
    ctx.admin.client.directorySync.mapGroup(ops.body.id, { mapping: { teamID: team.id, role: "admin" } }),
  ).rejects.toMatchObject({ status: 403 })
  const types = (await ctx.admin.client.audit.auth()).items.map((item) => item.type)
  for (const type of [
    "scim.group_created",
    "scim.group_mapped",
    "scim.member_added",
    "scim.member_removed",
    "scim.group_removed",
  ])
    expect(types).toContain(type as never)
})
