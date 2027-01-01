import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { MarketplaceCatalog } from "../src/marketplace"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-marketplace-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

describe("Marketplace", () => {
  test("lists GitHub and copies it into an unpublished toolbox draft", async () => {
    await using env = await setup()
    expect(env.builder.marketplace.list().map((entry) => entry.id)).toEqual(["github"])
    const spec = MarketplaceCatalog.specOf("github")
    expect(spec?.sources[0]).toMatchObject({ type: "api", baseUrl: "https://api.github.com" })
    const added = await env.builder.marketplace.add("github", admin)
    expect(added && "detail" in added && added.created).toBe(true)
    if (!added || !("detail" in added)) throw new Error("expected a toolbox")
    expect(added.detail.publishedVersion).toBeNull()
    expect(added.detail.spec.auth?.[0]).toMatchObject({ id: "github_token", type: "bearer" })
    const again = await env.builder.marketplace.add("github", admin)
    expect(again && "detail" in again && again.created).toBe(false)
    expect(await env.builder.marketplace.add("missing", admin)).toBeUndefined()
  })

  test("creates a custom HTTP toolbox draft with a bearer scheme", async () => {
    await using env = await setup()
    const added = await env.builder.marketplace.custom(
      {
        kind: "api",
        name: "orders",
        prefix: "orders",
        description: "Orders API",
        baseUrl: "https://api.orders.example.com",
        operationName: "list_orders",
        operationDescription: "List orders.",
        method: "GET",
        path: "/orders",
        auth: { type: "bearer" },
      },
      admin,
    )
    expect("detail" in added && added.created).toBe(true)
    if (!("detail" in added)) throw new Error("expected a toolbox")
    expect(added.detail.spec.auth?.[0]).toMatchObject({ type: "bearer", hosts: ["api.orders.example.com"] })
    expect(added.detail.publishedVersion).toBeNull()
  })
})
