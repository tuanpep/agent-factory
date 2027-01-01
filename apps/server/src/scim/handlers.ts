export * as ScimHandlers from "./handlers"

import { Accounts } from "@xone/builder/accounts"
import { AuditStore } from "@xone/builder/audit-store"
import type { Builder } from "@xone/builder/builder"
import type { DirectoryStore } from "@xone/builder/directory-store"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Scim } from "@xone/contracts/scim"
import { type Context, Hono } from "hono"
import type { z } from "zod"

import { Account } from "../auth/account"
import { ScimProtocol } from "./protocol"

const { Failure } = ScimProtocol
type Failure = InstanceType<typeof Failure>

/** The directory as the actor of an audit fact. It is not an account. */
export const ACTOR: Auth.Actor = {
  id: "directory" as Auth.Actor["id"],
  email: "",
  name: "Directory",
  role: "contributor",
}

export interface Options {
  store: DirectoryStore.Store
  identity: IdentityStore.Store
  app: Builder.Info
  audit: AuditStore.Store
  secretUses: (userID: string) => Promise<string[]>
}

export function create({ store, identity, app, audit, secretUses }: Options) {
  const accounts = {
    identity,
    audit,
    secretUses,
    disabled: (userID: string, actor: Auth.Actor) => app.agentRecords.handOver(userID, actor).then(() => {}),
  }
  const meta = (c: Context) => AuditStore.requestMeta(c.req.raw, c.env)
  const record = (c: Context, type: Audit.AuthType, subject: string | null, reason: string | null = null) =>
    audit.append({ type, actor: ACTOR.id, subject, ...meta(c), outcome: "ok", reason })

  /** The agents disabling this person would move or pause, for the dry run. */
  async function affected(userID: string): Promise<DirectoryStore.Planned["agents"]> {
    const people = new Map((await identity.listUsers()).map((account) => [account.id, account]))
    return app.agentRecords.list().flatMap((agent): DirectoryStore.Planned["agents"] => {
      if (agent.ownerID !== userID || agent.scope === "personal" || agent.state === "offboarded") return []
      const backup = agent.backupOwnerID ? people.get(agent.backupOwnerID) : undefined
      if (backup && !backup.disabled && !backup.service)
        return [{ agentID: agent.agentID, outcome: "moves" as const, ownerID: backup.id }]
      return ["configuring", "probation", "active"].includes(agent.state)
        ? [{ agentID: agent.agentID, outcome: "pauses" as const }]
        : []
    })
  }

  /** In a dry run, notes what would have happened and refuses, so the directory knows nothing changed. */
  async function gate(
    planned: Omit<DirectoryStore.Planned, "at" | "agents">,
    agents = async () => [] as DirectoryStore.Planned["agents"],
  ) {
    if (!app.settings.current().scim.dryRun) return
    await store.putPlanned({ ...planned, agents: await agents(), at: new Date().toISOString() })
    throw new Failure(403, "The directory sync is a dry run: nothing was changed. An admin can see what it would do.")
  }

  const location = (c: Context, kind: "Users" | "Groups", id: string) =>
    `${new URL(c.req.url).origin}${Scim.BASE_PATH}/${kind}/${id}`

  async function userResource(c: Context, link: DirectoryStore.UserLink, account: IdentityStore.Account) {
    const held = new Set(
      (await store.members()).filter((item) => item.userID === link.userID).map((item) => item.groupID),
    )
    return {
      schemas: [Scim.USER_SCHEMA],
      id: link.userID,
      ...(link.externalID ? { externalId: link.externalID } : {}),
      userName: link.userName,
      name: { givenName: link.givenName, familyName: link.familyName, formatted: account.name },
      displayName: link.displayName ?? account.name,
      emails: [{ value: account.email, type: "work", primary: true }],
      active: !account.disabled,
      ...(account.role === "admin" ? { roles: [{ value: "admin", primary: true }] } : {}),
      groups: (await store.groups())
        .filter((group) => held.has(group.id))
        .map((group) => ({ value: group.id, display: group.displayName })),
      meta: {
        resourceType: "User",
        created: link.createdAt,
        lastModified: link.updatedAt > account.updatedAt ? link.updatedAt : account.updatedAt,
        location: location(c, "Users", link.userID),
      },
    }
  }

  /** The accounts the directory manages. Others are invisible to it until it asks to create them. */
  async function managed() {
    const people = new Map((await identity.listUsers()).map((account) => [account.id, account]))
    return (await store.users()).flatMap((link) => {
      const account = people.get(link.userID)
      return account && !link.removed ? [{ link, account }] : []
    })
  }

  async function find(userID: string) {
    const found = (await managed()).find((item) => item.link.userID === userID)
    if (!found) throw new Failure(404, "No user with that ID")
    return found
  }

  function nameOf(user: ScimProtocol.User) {
    const full = [user.givenName, user.familyName].filter(Boolean).join(" ")
    return user.displayName || user.formatted || full || user.userName
  }

  /** The address the account takes: the one sent, else a user name that is one. */
  function emailOf(user: ScimProtocol.User) {
    const email = user.email ?? (user.userName.includes("@") ? user.userName : undefined)
    return email ? Account.normalizeEmail(email) : undefined
  }

  /** Another live link must not claim the same user name or external id. */
  async function unclaimed(user: ScimProtocol.User, userID?: string) {
    const clash = (await managed()).some(
      ({ link }) =>
        link.userID !== userID &&
        (link.userName.toLowerCase() === user.userName.toLowerCase() ||
          (!!user.externalID && link.externalID === user.externalID)),
    )
    if (clash) throw new Failure(409, "A user with that userName or externalId already exists", "uniqueness")
  }

  /**
   * Makes the account and link what the directory says. The same request again finds nothing to change, so it
   * writes and audits nothing.
   */
  async function apply(
    c: Context,
    link: DirectoryStore.UserLink,
    account: IdentityStore.Account,
    user: ScimProtocol.User,
  ) {
    await unclaimed(user, account.id)
    const allowAdmin = app.settings.current().scim.allowAdmin
    const email = emailOf(user) ?? account.email
    if (email !== account.email) {
      if (account.role === "admin" && !allowAdmin)
        throw new Failure(403, "The directory may not change an admin's address", "mutability")
      const taken = await identity.userByEmail(email)
      if (taken && taken.id !== account.id) throw new Failure(409, "Another account has that address", "uniqueness")
    }
    const promoted = allowAdmin && user.admin === true && account.role !== "admin"
    const demoted = user.admin === false && link.grantedAdmin && account.role === "admin"
    // An account disabled by hand stays disabled: the directory enables only what it disabled itself.
    const disabled = !user.active || (account.disabled && !link.disabledByDirectory)
    const next: IdentityStore.Account = {
      ...account,
      email,
      name: nameOf(user),
      role: promoted ? "admin" : demoted ? "contributor" : account.role,
      approver: promoted ? true : demoted ? false : account.approver,
      disabled,
    }
    const nextLink: DirectoryStore.UserLink = {
      ...link,
      userName: user.userName,
      externalID: user.externalID,
      givenName: user.givenName,
      familyName: user.familyName,
      displayName: user.displayName,
      removed: false,
      disabledByDirectory: disabled && (link.disabledByDirectory || !account.disabled),
      grantedAdmin: promoted || (link.grantedAdmin && next.role === "admin"),
    }
    const accountChanged = (["email", "name", "role", "disabled"] as const).some((key) => next[key] !== account[key])
    const linkChanged = JSON.stringify(nextLink) !== JSON.stringify(link)
    const disabling = !account.disabled && next.disabled
    if (accountChanged || linkChanged)
      await gate(
        {
          key: `user:${user.userName.toLowerCase()}`,
          action: disabling ? "disable" : account.disabled && !next.disabled ? "enable" : "update",
          name: next.name,
          userID: account.id,
        },
        disabling ? () => affected(account.id) : undefined,
      )
    if (accountChanged) {
      const refused = await Accounts.change(
        accounts,
        account,
        { ...next, updatedAt: new Date().toISOString() },
        { actor: ACTOR, ...meta(c) },
      )
      if (refused) throw new Failure(409, refused, "mutability")
      // A link sent to the old address must not open the account any more.
      if (next.email !== account.email) await identity.deleteAuthTokensForUser(account.id)
    } else if (next.disabled && !app.settings.current().scim.dryRun) {
      // A repeated disable finishes a hand-over that failed halfway.
      await accounts.disabled(account.id, ACTOR)
    }
    const saved = { ...nextLink, updatedAt: linkChanged ? new Date().toISOString() : link.updatedAt }
    if (linkChanged) await store.putUser(saved)
    if (next.email !== account.email || next.name !== account.name || (linkChanged && !disabling))
      await record(c, "scim.user_updated", account.id)
    await app.workspaces.refresh()
    return { link: saved, account: (await identity.user(account.id))! }
  }

  /** POST: create, or adopt the one account that is safely the same person. */
  async function provision(c: Context, user: ScimProtocol.User) {
    await unclaimed(user)
    const email = emailOf(user)
    if (!email) throw new Failure(400, "Send an email address, or a userName that is one", "invalidValue")
    const allowAdmin = app.settings.current().scim.allowAdmin
    const byEmail = await identity.userByEmail(email)
    const byName = user.userName.includes("@")
      ? await identity.userByEmail(Account.normalizeEmail(user.userName))
      : undefined
    if (byEmail && byName && byEmail.id !== byName.id)
      throw new Failure(409, "The userName and the email belong to different accounts", "uniqueness")
    const existing = byEmail ?? byName
    const now = new Date().toISOString()
    const links = await store.users()
    if (existing) {
      const before = links.find((link) => link.userID === existing.id)
      if (existing.service || existing.agentID)
        throw new Failure(409, "That address belongs to an account the directory cannot manage", "uniqueness")
      if (before && !before.removed) throw new Failure(409, "A user for that account already exists", "uniqueness")
      if (existing.role === "admin" && !allowAdmin)
        throw new Failure(
          409,
          "That address is an admin's. An admin has to allow the directory to manage admins",
          "uniqueness",
        )
      const disabled = !user.active || (existing.disabled && !before?.disabledByDirectory)
      await gate(
        { key: `user:${user.userName.toLowerCase()}`, action: "link", name: existing.name, userID: existing.id },
        disabled && !existing.disabled ? () => affected(existing.id) : undefined,
      )
      const link: DirectoryStore.UserLink = before ?? {
        userID: existing.id,
        userName: user.userName,
        disabledByDirectory: false,
        grantedAdmin: false,
        removed: false,
        createdAt: now,
        updatedAt: now,
      }
      const saved = await apply(c, { ...link, removed: false }, existing, user)
      // `apply` writes the link only when it differs, and a first link may not.
      await store.putUser(saved.link)
      await record(c, "scim.user_linked", existing.id)
      return saved
    }
    await gate({ key: `user:${user.userName.toLowerCase()}`, action: "create", name: nameOf(user) })
    const admin = allowAdmin && user.admin === true
    const account: IdentityStore.Account = {
      id: Id.create("user"),
      email,
      name: nameOf(user),
      role: admin ? "admin" : "contributor",
      approver: admin,
      passwordHash: null,
      disabled: !user.active,
      createdAt: now,
      updatedAt: now,
    }
    await identity.createUser(account)
    await app.workspaces.joinDefault(account.id, admin ? "admin" : "viewer")
    const link: DirectoryStore.UserLink = {
      userID: account.id,
      userName: user.userName,
      externalID: user.externalID,
      givenName: user.givenName,
      familyName: user.familyName,
      displayName: user.displayName,
      disabledByDirectory: !user.active,
      grantedAdmin: admin,
      removed: false,
      createdAt: now,
      updatedAt: now,
    }
    await store.putUser(link)
    await record(c, "scim.user_created", account.id, account.role)
    return { link, account }
  }

  const current = (link: DirectoryStore.UserLink, account: IdentityStore.Account): ScimProtocol.User => ({
    userName: link.userName,
    externalID: link.externalID,
    displayName: link.displayName,
    givenName: link.givenName,
    familyName: link.familyName,
    formatted: account.name,
    email: account.email,
    active: !account.disabled,
  })

  async function groupResource(c: Context, group: DirectoryStore.Group) {
    const omit = (new URL(c.req.url).searchParams.get("excludedAttributes") ?? "").split(",").includes("members")
    const names = new Map((await identity.listUsers()).map((account) => [account.id, account.name]))
    return {
      schemas: [Scim.GROUP_SCHEMA],
      id: group.id,
      ...(group.externalID ? { externalId: group.externalID } : {}),
      displayName: group.displayName,
      ...(omit
        ? {}
        : {
            members: (await membersOf(group.id)).map((value) => ({ value, display: names.get(value) })),
          }),
      meta: {
        resourceType: "Group",
        created: group.createdAt,
        lastModified: group.updatedAt,
        location: location(c, "Groups", group.id),
      },
    }
  }

  const membersOf = async (groupID: string) =>
    (await store.members()).filter((item) => item.groupID === groupID).map((item) => item.userID)

  async function findGroup(id: string) {
    const group = (await store.groups()).find((item) => item.id === id)
    if (!group) throw new Failure(404, "No group with that ID")
    return group
  }

  /** Writes a group and its membership. Only the difference is stored and audited. */
  async function saveGroup(
    c: Context,
    before: DirectoryStore.Group | undefined,
    wanted: ScimProtocol.Group,
  ): Promise<DirectoryStore.Group> {
    const clash = (await store.groups()).some(
      (group) =>
        group.id !== before?.id &&
        (group.displayName.toLowerCase() === wanted.displayName.toLowerCase() ||
          (!!wanted.externalID && group.externalID === wanted.externalID)),
    )
    if (clash) throw new Failure(409, "A group with that displayName or externalId already exists", "uniqueness")
    const held = new Set(before ? await membersOf(before.id) : [])
    const added = [...wanted.members].filter((id) => !held.has(id))
    const removed = [...held].filter((id) => !wanted.members.has(id))
    const known = new Set((await managed()).map((item) => item.link.userID))
    if (added.some((id) => !known.has(id)))
      throw new Failure(400, "Members must be users the directory has created", "invalidValue")
    const renamed = !before || before.displayName !== wanted.displayName || before.externalID !== wanted.externalID
    if (before && !renamed && !added.length && !removed.length) return before
    await gate({
      key: `group:${wanted.displayName.toLowerCase()}`,
      action: "group",
      name: `${wanted.displayName} (+${added.length} -${removed.length})`,
    })
    const now = new Date().toISOString()
    const group: DirectoryStore.Group = {
      ...(before ?? { id: Id.create("directoryGroup"), createdAt: now }),
      displayName: wanted.displayName,
      externalID: wanted.externalID,
      updatedAt: now,
    }
    await store.putGroup(group)
    await store.addMembers(group.id, added)
    await store.removeMembers(group.id, removed)
    // A fact's subject is a user; a group is named in the reason.
    if (renamed)
      await record(c, before ? "scim.group_updated" : "scim.group_created", null, `${group.id} ${group.displayName}`)
    for (const userID of added) await record(c, "scim.member_added", userID, group.id)
    for (const userID of removed) await record(c, "scim.member_removed", userID, group.id)
    await app.workspaces.refresh()
    return group
  }

  async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
    const value = await c.req.json().catch(() => {
      throw new Failure(400, "Send a JSON body", "invalidSyntax")
    })
    const parsed = schema.safeParse(value)
    if (parsed.success) return parsed.data
    throw new Failure(
      400,
      parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
      "invalidValue",
    )
  }

  // One write at a time, so a look and the write it decides cannot interleave with another request's.
  const queue: { last: Promise<unknown> } = { last: Promise.resolve() }
  const answer = (work: (c: Context) => Promise<Response>) => (c: Context) => {
    const run = () =>
      work(c).catch((cause: unknown) => {
        if (cause instanceof Failure) return ScimProtocol.failure(cause)
        throw cause
      })
    if (c.req.method === "GET") return run()
    const next = queue.last.then(run, run)
    queue.last = next
    return next
  }

  const created = async (c: Context, resource: { meta: { location: string } }) =>
    ScimProtocol.json(resource, 201, { location: resource.meta.location })
  const id = (c: Context) => c.req.param("id") ?? ""
  const routes = Api.routes.scim

  return new Hono()
    .get(routes.config.path, () =>
      ScimProtocol.json({
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 200 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [
          { type: "oauthbearertoken", name: "Bearer token", description: "The directory credential an admin made" },
        ],
      }),
    )
    .get(routes.resourceTypes.path, () =>
      ScimProtocol.listResponse(
        2,
        1,
        (["User", "Group"] as const).map((name) => ({
          schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
          id: name,
          name,
          endpoint: `/${name}s`,
          schema: name === "User" ? Scim.USER_SCHEMA : Scim.GROUP_SCHEMA,
        })),
      ),
    )
    .get(routes.schemas.path, () =>
      ScimProtocol.listResponse(
        2,
        1,
        [
          {
            id: Scim.USER_SCHEMA,
            name: "User",
            attributes: ["userName", "externalId", "name", "displayName", "emails", "active", "roles"],
          },
          { id: Scim.GROUP_SCHEMA, name: "Group", attributes: ["displayName", "externalId", "members"] },
        ].map(({ attributes, ...schema }) => ({ ...schema, attributes: attributes.map((name) => ({ name })) })),
      ),
    )
    .get(
      routes.users.path,
      answer(async (c) => {
        const found = ScimProtocol.list(new URL(c.req.url), await managed(), ({ link, account }) => ({
          id: [link.userID],
          username: [link.userName],
          externalid: [link.externalID],
          displayname: [link.displayName ?? account.name],
          emails: [account.email],
          "emails.value": [account.email],
        }))
        const resources = await Promise.all(found.page.map((item) => userResource(c, item.link, item.account)))
        return ScimProtocol.listResponse(found.total, found.startIndex, resources)
      }),
    )
    .post(
      routes.createUser.path,
      answer(async (c) => {
        const saved = await provision(c, ScimProtocol.fromBody(await body(c, Scim.UserBody), true))
        return created(c, await userResource(c, saved.link, saved.account))
      }),
    )
    .get(
      routes.user.path,
      answer(async (c) => {
        const { link, account } = await find(id(c))
        return ScimProtocol.json(await userResource(c, link, account))
      }),
    )
    .put(
      routes.replaceUser.path,
      answer(async (c) => {
        const { link, account } = await find(id(c))
        const input = await body(c, Scim.UserBody)
        const saved = await apply(c, link, account, ScimProtocol.fromBody(input, !account.disabled))
        return ScimProtocol.json(await userResource(c, saved.link, saved.account))
      }),
    )
    .patch(
      routes.patchUser.path,
      answer(async (c) => {
        const { link, account } = await find(id(c))
        const input = await body(c, Scim.PatchBody)
        const saved = await apply(c, link, account, ScimProtocol.patchUser(current(link, account), input))
        return ScimProtocol.json(await userResource(c, saved.link, saved.account))
      }),
    )
    .delete(
      routes.removeUser.path,
      answer(async (c) => {
        // The account and its history stay; it is disabled and leaves the directory's view.
        const { link, account } = await find(id(c))
        await gate(
          { key: `user:${link.userName.toLowerCase()}`, action: "remove", name: account.name, userID: account.id },
          () => affected(account.id),
        )
        const saved = await apply(c, link, account, { ...current(link, account), active: false })
        for (const group of await store.groups()) await store.removeMembers(group.id, [account.id])
        await store.putUser({ ...saved.link, removed: true })
        await record(c, "scim.user_removed", account.id)
        await app.workspaces.refresh()
        return new Response(null, { status: 204 })
      }),
    )
    .get(
      routes.groups.path,
      answer(async (c) => {
        const members = await store.members()
        const found = ScimProtocol.list(new URL(c.req.url), await store.groups(), (group) => ({
          id: [group.id],
          displayname: [group.displayName],
          externalid: [group.externalID],
          members: members.filter((item) => item.groupID === group.id).map((item) => item.userID),
        }))
        const resources = await Promise.all(found.page.map((group) => groupResource(c, group)))
        return ScimProtocol.listResponse(found.total, found.startIndex, resources)
      }),
    )
    .post(
      routes.createGroup.path,
      answer(async (c) => {
        const input = await body(c, Scim.GroupBody)
        const group = await saveGroup(c, undefined, {
          displayName: input.displayName,
          externalID: input.externalId || undefined,
          members: new Set(input.members?.map((member) => member.value)),
        })
        return created(c, await groupResource(c, group))
      }),
    )
    .get(
      routes.group.path,
      answer(async (c) => ScimProtocol.json(await groupResource(c, await findGroup(id(c))))),
    )
    .put(
      routes.replaceGroup.path,
      answer(async (c) => {
        const before = await findGroup(id(c))
        const input = await body(c, Scim.GroupBody)
        const group = await saveGroup(c, before, {
          displayName: input.displayName,
          externalID: input.externalId || undefined,
          members: new Set(input.members?.map((member) => member.value)),
        })
        return ScimProtocol.json(await groupResource(c, group))
      }),
    )
    .patch(
      routes.patchGroup.path,
      answer(async (c) => {
        const before = await findGroup(id(c))
        const patched = ScimProtocol.patchGroup(
          {
            displayName: before.displayName,
            externalID: before.externalID,
            members: new Set(await membersOf(before.id)),
          },
          await body(c, Scim.PatchBody),
        )
        await saveGroup(c, before, patched)
        return new Response(null, { status: 204 })
      }),
    )
    .delete(
      routes.removeGroup.path,
      answer(async (c) => {
        const group = await findGroup(id(c))
        const members = await membersOf(group.id)
        await gate({
          key: `group:${group.displayName.toLowerCase()}`,
          action: "group",
          name: `${group.displayName} (removed)`,
        })
        // The team, its agents and its history stay. Only what the group gave goes.
        await store.removeGroup(group.id)
        await record(c, "scim.group_removed", null, `${group.id} ${group.displayName}`)
        for (const userID of members) await record(c, "scim.member_removed", userID, group.id)
        await app.workspaces.refresh()
        return new Response(null, { status: 204 })
      }),
    )
}
