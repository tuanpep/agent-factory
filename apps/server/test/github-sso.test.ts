import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import type { Auth } from "@xone/contracts/auth"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"
import { startGithubIdp } from "./lib/github-idp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEY = Buffer.alloc(32, 9).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }
const CLIENT_SECRET = "github-client-secret-123"

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-github-sso-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const secretStore = SecretStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore,
    identity,
    secretKeyring: KEYRING,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  const github = startGithubIdp({ clientID: "github-client", clientSecret: CLIENT_SECRET })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
    () => github.close(),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  await admin.client.secret.put("GITHUB_CLIENT_SECRET", { value: CLIENT_SECRET })
  const current = await admin.client.settings.get()
  await admin.client.settings.update({
    ...current,
    sso: {
      providers: [
        {
          id: "github",
          name: "GitHub",
          kind: "github",
          issuer: github.issuer,
          clientID: github.clientID,
          clientSecretRef: "GITHUB_CLIENT_SECRET",
          allowedEmailDomains: ["example.test"],
          defaultRole: "contributor",
          autoProvision: true,
        },
      ],
    },
  })
  return { identity, url, github }
}

async function start(ctx: { url: string }) {
  const response = await fetch(`${ctx.url}/api/auth/sso/start`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ provider: "github" }),
  })
  expect(response.status).toBe(200)
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("xone_sso="))
    ?.split(";")[0]
  expect(cookie).toBeTruthy()
  const body = (await response.json()) as Auth.SsoStartResult
  return { authorizationUrl: body.authorizationUrl, cookie: cookie! }
}

async function callback(callbackUrl: string, cookie: string) {
  const response = await fetch(callbackUrl, { redirect: "manual", headers: { cookie } })
  const token = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("xone_session="))
    ?.split(";")[0]
    ?.slice("xone_session=".length)
  return { response, token, location: response.headers.get("location") }
}

test("github sso: brands the public provider, completes PKCE and provisions a verified email", async () => {
  const ctx = await setup()
  const listed = await fetch(`${ctx.url}/api/auth/sso/providers`)
  const text = await listed.text()
  expect(JSON.parse(text)).toEqual([{ id: "github", name: "GitHub", brand: "github" }])
  expect(text).not.toContain(ctx.github.issuer)
  expect(text).not.toContain("GITHUB_CLIENT_SECRET")

  const started = await start(ctx)
  const params = new URL(started.authorizationUrl).searchParams
  expect(params.get("client_id")).toBe(ctx.github.clientID)
  expect(params.get("scope")).toBe("read:user user:email")
  expect(params.get("code_challenge_method")).toBe("S256")
  expect(params.get("code_challenge")).toBeTruthy()
  expect(params.get("nonce")).toBeNull()

  const authorized = ctx.github.authorize(started.authorizationUrl, {
    id: 4242,
    login: "alice",
    name: "Alice",
    emails: [
      { email: "other@example.test", verified: true },
      { email: "alice@example.test", primary: true, verified: true },
    ],
  })
  const finished = await callback(authorized.callbackUrl, started.cookie)
  expect(finished.response.status).toBe(302)
  expect(finished.location).toBe(`${ctx.url}/`)
  expect(finished.token).toBeTruthy()
  expect(ctx.github.tokenRequests()[0]?.get("code_verifier")).toBeTruthy()
  const account = await ctx.identity.userByEmail("alice@example.test")
  expect(account).toMatchObject({ email: "alice@example.test", name: "Alice" })
  expect(await ctx.identity.identity("github", "4242")).toEqual({
    provider: "github",
    subject: "4242",
    userID: account!.id,
  })
})

test("github sso: refuses an account with no verified email", async () => {
  const ctx = await setup()
  const started = await start(ctx)
  const authorized = ctx.github.authorize(started.authorizationUrl, {
    id: 7,
    login: "bob",
    emails: [{ email: "bob@example.test", primary: true, verified: false }],
  })
  const finished = await callback(authorized.callbackUrl, started.cookie)
  expect(finished.response.status).toBe(401)
  expect(finished.token).toBeUndefined()
  expect(await ctx.identity.userByEmail("bob@example.test")).toBeUndefined()
})

test("sso: lists a Google brand from the issuer without exposing it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-google-brand-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    secretKeyring: KEYRING,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  await admin.client.secret.put("GOOGLE_CLIENT_SECRET", { value: CLIENT_SECRET })
  const current = await admin.client.settings.get()
  await admin.client.settings.update({
    ...current,
    sso: {
      providers: [
        {
          id: "google",
          name: "Google",
          issuer: "https://accounts.google.com",
          clientID: "google-client",
          clientSecretRef: "GOOGLE_CLIENT_SECRET",
          allowedEmailDomains: [],
          defaultRole: "contributor",
          autoProvision: false,
        },
      ],
    },
  })
  const listed = await fetch(`${url}/api/auth/sso/providers`)
  const text = await listed.text()
  expect(JSON.parse(text)).toEqual([{ id: "google", name: "Google", brand: "google" }])
  expect(text).not.toContain("accounts.google.com")
  expect(text).not.toContain("google-client")
})
