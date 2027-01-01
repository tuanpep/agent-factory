export * as ScimProtocol from "./protocol"

import { Scim } from "@xone/contracts/scim"

/** An answer in the shape RFC 7644 gives errors. */
export class Failure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly scimType?: "uniqueness" | "invalidValue" | "invalidFilter" | "invalidSyntax" | "mutability",
  ) {
    super(message)
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/scim+json", ...headers },
  })
}

export function failure(cause: Failure) {
  return json(
    {
      schemas: [Scim.ERROR_SCHEMA],
      status: String(cause.status),
      detail: cause.message,
      ...(cause.scimType ? { scimType: cause.scimType } : {}),
    },
    cause.status,
  )
}

export function bool(value: unknown) {
  if (typeof value === "boolean") return value
  if (typeof value === "string" && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true"
  throw new Failure(400, "Expected true or false", "invalidValue")
}

/** What the directory keeps about a person, whichever request shape carried it. */
export interface User {
  userName: string
  externalID?: string
  displayName?: string
  givenName?: string
  familyName?: string
  formatted?: string
  /** The primary or work address sent; `userName` stands in when none was. */
  email?: string
  active: boolean
  /** Present only when the request spoke about roles. */
  admin?: boolean
}

type Email = NonNullable<Scim.UserBody["emails"]>[number]

function primaryEmail(emails: Email[]) {
  const primary = emails.find((item) => item.primary !== undefined && item.primary !== null && bool(item.primary))
  return (primary ?? emails.find((item) => item.type === "work") ?? emails[0])?.value || undefined
}

const isAdmin = (roles: unknown[]) =>
  roles.some((role) => {
    const value = typeof role === "string" ? role : (role as { value?: unknown } | null)?.value
    return typeof value === "string" && value.toLowerCase() === "admin"
  })

/** A full resource, as POST and PUT send it. */
export function fromBody(body: Scim.UserBody, active: boolean): User {
  return {
    userName: body.userName,
    externalID: body.externalId || undefined,
    displayName: body.displayName || undefined,
    givenName: body.name?.givenName || undefined,
    familyName: body.name?.familyName || undefined,
    formatted: body.name?.formatted || undefined,
    email: primaryEmail(body.emails ?? []),
    active: body.active === undefined || body.active === null ? active : bool(body.active),
    ...(body.roles ? { admin: isAdmin(body.roles) } : {}),
  }
}

const CORE = /^urn:ietf:params:scim:schemas:core:2\.0:(user|group):/

const attribute = (path: string) => path.trim().toLowerCase().replace(CORE, "")

function text(value: unknown) {
  if (value === null || value === undefined) return undefined
  if (typeof value !== "string" || value.length > 320) throw new Failure(400, "Expected a short string", "invalidValue")
  return value.trim() || undefined
}

function set(user: User, path: string, value: unknown, removing: boolean): User {
  const given = removing ? undefined : value
  const key = attribute(path)
  if (key === "active") return removing ? user : { ...user, active: bool(value) }
  if (key === "username") return { ...user, userName: text(given) ?? user.userName }
  if (key === "externalid") return { ...user, externalID: text(given) }
  if (key === "displayname") return { ...user, displayName: text(given) }
  if (key === "name.givenname") return { ...user, givenName: text(given) }
  if (key === "name.familyname") return { ...user, familyName: text(given) }
  if (key === "name.formatted") return { ...user, formatted: text(given) }
  if (key === "name")
    return Object.entries((given ?? { givenName: null, familyName: null, formatted: null }) as object).reduce(
      (next, [part, item]) => set(next, `name.${part}`, item, removing),
      user,
    )
  if (key === "emails")
    return removing ? user : { ...user, email: primaryEmail((Array.isArray(value) ? value : [value]) as Email[]) }
  if (key === "emails.value" || /^emails\[.*\]\.value$/.test(key))
    // A home or other address is not the one the account signs in with.
    return removing || /type eq "(?!work")/.test(key) ? user : { ...user, email: text(value) }
  if (key === "roles" || /^roles\[.*\](\.value)?$/.test(key))
    return { ...user, admin: !removing && isAdmin(Array.isArray(value) ? value : [value]) }
  return user
}

const operation = (op: string) => {
  const name = op.toLowerCase()
  if (name === "add" || name === "replace" || name === "remove") return name
  throw new Failure(400, `Unknown operation '${op}'`, "invalidSyntax")
}

/** Applies Okta's and Entra's PATCH shapes, with or without a path. Attributes we do not keep are ignored. */
export function patchUser(user: User, body: Scim.PatchBody): User {
  return body.Operations.reduce((current, item) => {
    const removing = operation(item.op) === "remove"
    if (item.path) return set(current, item.path, item.value, removing)
    if (!item.value || typeof item.value !== "object") throw new Failure(400, "Give a path or a value", "invalidValue")
    return Object.entries(item.value).reduce((next, [path, value]) => set(next, path, value, removing), current)
  }, user)
}

export interface Group {
  displayName: string
  externalID?: string
  members: Set<string>
}

const memberIDs = (value: unknown) =>
  (Array.isArray(value) ? value : [value]).map((item) => {
    const id = (item as { value?: unknown } | null)?.value
    if (typeof id !== "string") throw new Failure(400, "Each member needs a value", "invalidValue")
    return id
  })

export function patchGroup(group: Group, body: Scim.PatchBody): Group {
  const apply = (current: Group, op: "add" | "replace" | "remove", path: string, value: unknown): Group => {
    const key = attribute(path)
    const one = /^members\[\s*value eq "([^"]*)"\s*\]$/.exec(path.trim().replace(/^members/i, "members"))?.[1]
    if (one !== undefined) {
      if (op !== "remove") throw new Failure(400, "Use add to give a member", "invalidValue")
      return { ...current, members: new Set([...current.members].filter((id) => id !== one)) }
    }
    if (key === "members") {
      const ids = value === undefined || value === null ? undefined : memberIDs(value)
      if (op === "add") return { ...current, members: new Set([...current.members, ...(ids ?? [])]) }
      if (op === "replace") return { ...current, members: new Set(ids ?? []) }
      return { ...current, members: new Set(ids ? [...current.members].filter((id) => !ids.includes(id)) : []) }
    }
    if (key === "displayname") return { ...current, displayName: text(value) ?? current.displayName }
    if (key === "externalid") return { ...current, externalID: op === "remove" ? undefined : text(value) }
    return current
  }
  return body.Operations.reduce((current, item) => {
    const op = operation(item.op)
    if (item.path) return apply(current, op, item.path, item.value)
    if (!item.value || typeof item.value !== "object") throw new Failure(400, "Give a path or a value", "invalidValue")
    return Object.entries(item.value).reduce((next, [path, value]) => apply(next, op, path, value), current)
  }, group)
}

const CLAUSE = /^\s*([\w.:$]+(?:\[\s*\w+ eq "[^"]*"\s*\])?(?:\.\w+)?)\s+eq\s+("(?:[^"\\]|\\.)*"|true|false)\s*/i

/** `eq` clauses joined by `and`, which is what both directories send. */
export function filter(expression: string): { attribute: string; value: string }[] {
  const match = CLAUSE.exec(expression)
  if (!match) throw new Failure(400, "Only 'attribute eq value' filters are supported", "invalidFilter")
  const clause = {
    attribute: attribute(match[1]!).replace(/^emails\[.*\]/, "emails"),
    value: match[2]!.startsWith('"') ? (JSON.parse(match[2]!) as string) : match[2]!,
  }
  const rest = expression.slice(match[0].length)
  if (!rest) return [clause]
  const joined = /^and\s+/i.exec(rest)
  if (!joined) throw new Failure(400, "Filter clauses may only be joined with 'and'", "invalidFilter")
  return [clause, ...filter(rest.slice(joined[0].length))]
}

/** The page of a list. `attributes` gives each filterable attribute's values; ids and external ids match exactly. */
export function list<T>(url: URL, items: T[], attributes: (item: T) => Record<string, (string | undefined)[]>) {
  const expression = url.searchParams.get("filter")
  const clauses = expression ? filter(expression) : []
  const matched = items.filter((item) => {
    const values = attributes(item)
    return clauses.every((clause) => {
      const held = values[clause.attribute]
      if (!held) throw new Failure(400, `Cannot filter on '${clause.attribute}'`, "invalidFilter")
      const exact = clause.attribute === "id" || clause.attribute === "externalid" || clause.attribute === "members"
      return held.some((value) =>
        exact ? value === clause.value : value?.toLowerCase() === clause.value.toLowerCase(),
      )
    })
  })
  const startIndex = Math.max(1, Number(url.searchParams.get("startIndex")) || 1)
  const requested = url.searchParams.get("count")
  const count = requested === null ? 100 : Math.min(200, Math.max(0, Number(requested) || 0))
  return { total: matched.length, startIndex, page: matched.slice(startIndex - 1, startIndex - 1 + count) }
}

export function listResponse(total: number, startIndex: number, resources: unknown[]) {
  return json({
    schemas: [Scim.LIST_SCHEMA],
    totalResults: total,
    startIndex,
    itemsPerPage: resources.length,
    Resources: resources,
  })
}
