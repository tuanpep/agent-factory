/** MCP apps in the toolbox store: the opt-in is written only by `saveApps`, and HTML goes with its toolbox. */
import { expect, test } from "bun:test"

import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { ToolboxStore } from "../src/toolbox-store"
import { PostgresToolboxStore } from "../src/toolbox-store/postgres"

const url = process.env.XONE_TEST_DATABASE_URL
const adapters: [string, () => Promise<ToolboxStore.Store>][] = [
  ["memory", async () => ToolboxStore.memory()],
  ...(url
    ? ([["postgres", () => PostgresToolboxStore.open(url)]] satisfies [string, () => Promise<ToolboxStore.Store>][])
    : []),
]

for (const [name, open] of adapters)
  test(`${name}: keeps the opt-in, pinned apps and HTML`, async () => {
    const store = await open()
    const id = Id.create("toolbox")
    const now = new Date().toISOString()
    const head: ToolboxStore.HeadRecord = {
      id,
      name: `apps-${id}`,
      enabled: true,
      draftVersion: 1,
      publishedVersion: null,
      ownerID: null,
      envFallback: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    const hash = "a".repeat(64)
    const version: ToolboxStore.VersionRecord = {
      id,
      version: 1,
      spec: Toolbox.Spec.parse({
        name: "apps",
        prefix: "apps",
        sources: [{ type: "mcp", id: "src", transport: { type: "http", url: "https://mcp.example.com", headers: {} } }],
      }),
      hash: "h",
      status: "draft",
      note: null,
      revertedFrom: null,
      ownerID: null,
      envFallback: false,
      createdAt: now,
      publishedAt: null,
      apps: { apps_show: { visibility: ["app"], uri: "ui://apps/show", hash, size: 3 } },
    }
    await store.create(head, version)
    await store.saveAppResource(id, hash, "<p>")
    await store.saveAppResource(id, hash, "<p>")
    await store.saveApps(id, { enabled: true, hosts: ["https://api.example.com"] })
    // A write holding an older head does not turn the opt-in back off, and cannot set it.
    await store.saveMaintainers({ ...head, apps: { enabled: false, hosts: [] } }, [])
    expect((await store.head(id))?.apps).toEqual({ enabled: true, hosts: ["https://api.example.com"] })
    expect((await store.load()).versions.find((entry) => entry.id === id)?.apps).toEqual(version.apps)
    expect(await store.appResource(id, hash)).toBe("<p>")
    await store.remove({ ...head, deletedAt: now })
    expect(await store.appResource(id, hash)).toBeUndefined()
    await store.close()
  })
