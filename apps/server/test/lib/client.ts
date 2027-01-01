import { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"

import { Account } from "../../src/auth/account"
import { Password } from "../../src/auth/password"

export const ADMIN = { email: "admin@example.test", password: "admin-password-123", name: "Admin" }

/** Still argon2id through the server hasher, with a cheaper cost so setups stay fast. */
const TEST_HASH = { memoryCost: 1024, timeCost: 1 }

export interface SeedInput {
  email: string
  name?: string
  role?: Auth.Role
  password?: string
  disabled?: boolean
}

/** Seeds an account in the memory identity store with a real password hash. */
export async function seedUser(identity: IdentityStore.Store, input: SeedInput) {
  const password = input.password ?? "user-password-123"
  const now = new Date().toISOString()
  const account: IdentityStore.Account = {
    id: Id.create("user"),
    email: Account.normalizeEmail(input.email),
    name: input.name ?? input.email.split("@")[0] ?? "User",
    role: input.role ?? "contributor",
    passwordHash: await Password.hash(password, TEST_HASH),
    disabled: input.disabled ?? false,
    createdAt: now,
    updatedAt: now,
  }
  await identity.createUser(account)
  return { account, password }
}

/** Signs in with a cookie session, then creates a personal access token through the real token route. */
export async function tokenFor(
  baseUrl: string,
  email: string,
  password: string,
  scopes?: Auth.Scope[],
): Promise<string> {
  const jar = cookieJar(baseUrl)
  const login = await jar.request("/api/auth/login", { body: { email, password }, origin: baseUrl })
  if (!login.ok) throw new Error(`Sign-in request failed: ${login.status} ${await login.text()}`)
  const user = (await login.json()) as Auth.User
  const granted = scopes ?? (user.role === "admin" ? ["read", "write", "admin"] : ["read", "write"])
  const response = await jar.request("/api/tokens", {
    body: { name: "test-token", scopes: granted },
    origin: baseUrl,
  })
  if (!response.ok) throw new Error(`Token request failed: ${response.status} ${await response.text()}`)
  const body = (await response.json()) as { token: string }
  return body.token
}

/** Seeds a user and returns an authenticated typed client for them. */
export async function userSession(baseUrl: string, identity: IdentityStore.Store, input: SeedInput) {
  const seeded = await seedUser(identity, input)
  const token = await tokenFor(baseUrl, seeded.account.email, seeded.password)
  const client = withCreateDefaults(Client.create({ baseUrl, token }), seeded.account.id)
  return { ...seeded, token, client }
}

/** Fresh installs enforce owner and purpose. Existing tests create agents with only a name. */
export function withCreateDefaults<T extends ReturnType<typeof Client.create>>(client: T, ownerID: string): T {
  const create = client.agent.create.bind(client.agent)
  const createDraft = client.agent.createDraft.bind(client.agent)
  const importAgent = client.agent.import.bind(client.agent)
  client.agent.create = (input) => create({ ownerID, purpose: "Test agent.", ...input })
  client.agent.createDraft = (input) => createDraft({ ownerID, purpose: "Test agent.", ...input })
  client.agent.import = (input) => importAgent({ ownerID, purpose: "Test agent.", ...input })
  return client
}

/** Seeds the standard admin account and returns an authenticated admin client. */
export function adminSession(baseUrl: string, identity: IdentityStore.Store, overrides: Partial<SeedInput> = {}) {
  return userSession(baseUrl, identity, { ...ADMIN, role: "admin", ...overrides })
}

/** A minimal cookie jar over raw fetch for login/session and Origin/CSRF tests. */
export function cookieJar(baseUrl: string) {
  const cookies = new Map<string, string>()
  async function request(
    path: string,
    init: {
      method?: string
      body?: unknown
      origin?: string | null
      headers?: Record<string, string>
      redirect?: RequestRedirect
    } = {},
  ) {
    const headers = new Headers(init.headers)
    if (init.body !== undefined) headers.set("content-type", "application/json")
    if (init.origin !== undefined && init.origin !== null) headers.set("origin", init.origin)
    const cookieHeader = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ")
    if (cookieHeader) headers.set("cookie", cookieHeader)
    const response = await fetch(`${baseUrl}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: init.redirect,
    })
    const header = response.headers as Headers & { getSetCookie?: () => string[] }
    const setCookies = header.getSetCookie?.() ?? (header.get("set-cookie") ? [header.get("set-cookie")!] : [])
    for (const cookie of setCookies) {
      const [pair, ...attributes] = cookie.split(";")
      if (!pair) continue
      const index = pair.indexOf("=")
      if (index < 0) continue
      const name = pair.slice(0, index).trim()
      const value = pair.slice(index + 1).trim()
      const maxAge = attributes
        .map((attribute) => attribute.trim().toLowerCase())
        .find((attribute) => attribute.startsWith("max-age="))
      if (!value || maxAge === "max-age=0") cookies.delete(name)
      else cookies.set(name, value)
    }
    return response
  }
  return {
    request,
    cookie: (name: string) => cookies.get(name),
    header: () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
  }
}
