import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Store } from "@xone/agent/store"
import { Provider } from "@xone/contracts/provider"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { SecretStore } from "../src/secret-store"

const ask = { system: "s", messages: [{ role: "user", content: "hi" }], tools: [] } as never

const secretKeyring = {
  active: "k1",
  keys: { k1: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64") },
}

async function setup(providers: ProviderStore.Store, secretStore: SecretStore.Store) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-refresh-"))
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    providers,
    secretStore,
    secretKeyring,
    native: { workspaceDir: path.join(directory, "workspace") },
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function openai() {
  const seen: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      seen.push(request.headers.get("authorization"))
      return Response.json({
        id: "1",
        object: "chat.completion",
        created: 0,
        model: "m",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    seen,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}

const input = (baseUrl: string, apiKey: string) =>
  Provider.CreateInput.parse({ name: "P", models: ["m"], baseUrl, apiKey })

test("concurrent model calls all use the key another server just stored", async () => {
  await using api = openai()
  const providers = ProviderStore.memory()
  const secrets = SecretStore.memory()
  await using a = await setup(providers, secrets)
  await using b = await setup(providers, secrets)
  const made = await a.builder.providers.create(input(api.url, "first-key-value"))
  if (!("provider" in made)) throw new Error(JSON.stringify(made))
  await b.builder.secrets.reload()
  const model = b.builder.engine.modelFor({ provider: made.provider.id, model: "m" } as never)
  const call = () => model.generate(ask)
  await call()
  const revision = made.provider.revision
  await a.builder.providers.update(made.provider.id, {
    ...input(api.url, "second-key-value"),
    revision,
  })
  await Promise.all([call(), call(), call(), call()])
  expect(api.seen.slice(1)).toEqual(Array(4).fill("Bearer second-key-value"))
})

test("a provider saved while storage is being read stays loaded", async () => {
  const stored = ProviderStore.memory()
  let gate: Promise<void> | undefined
  const slow: ProviderStore.Store = {
    ...stored,
    entries: async () => {
      const entries = await stored.entries()
      await gate
      return entries
    },
  }
  await using api = openai()
  await using ctx = await setup(slow, SecretStore.memory())
  const first = await ctx.builder.providers.create(input(api.url, "first-key-value"))
  if (!("provider" in first)) throw new Error(JSON.stringify(first))
  const release = Promise.withResolvers<void>()
  gate = release.promise
  const reading = ctx.builder.engine.modelFor({ provider: first.provider.id, model: "m" } as never).generate(ask)
  await Bun.sleep(20)
  gate = undefined
  await ctx.builder.providers.create({ ...input(api.url, "second-key-value"), name: "Q" })
  release.resolve()
  await reading
  expect(ctx.builder.providers.list().map((provider) => provider.name)).toEqual(["P", "Q"])
})
