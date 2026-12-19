import { SQL } from "bun"
import { expect, test } from "bun:test"
import path from "node:path"

import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { PostgresMemoryStore } from "@xone/builder/memory-store/postgres"
import { PostgresProviderStore } from "@xone/builder/provider-store/postgres"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"

const stores = {
  run: PostgresStore.connect,
  agent: PostgresAgentStore.connect,
  registry: PostgresRegistryStore.connect,
  identity: PostgresIdentityStore.connect,
  secret: PostgresSecretStore.connect,
  provider: PostgresProviderStore.connect,
  memory: PostgresMemoryStore.connect,
}

for (const [name, connect] of Object.entries(stores)) {
  test.skipIf(!url)(`closing a borrowed ${name} store leaves its siblings usable`, async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    try {
      await Migrations.applyAll(sql, [
        PostgresStore.migration,
        PostgresAgentStore.migration,
        PostgresRegistryStore.migration,
        PostgresIdentityStore.migration,
        PostgresSecretStore.migration,
        PostgresProviderStore.migration,
        PostgresMemoryStore.migration,
      ])
      const runs = PostgresStore.connect(sql)
      const agents = PostgresAgentStore.connect(sql)
      const registry = PostgresRegistryStore.connect(sql)
      const identity = PostgresIdentityStore.connect(sql)
      const secret = PostgresSecretStore.connect(sql)
      const provider = PostgresProviderStore.connect(sql)
      const memory = PostgresMemoryStore.connect(sql)

      await connect(sql).close()
      expect(await runs.list()).toEqual([])
      expect(await agents.list()).toEqual([])
      expect(await registry.list()).toEqual([])
      expect(await identity.listUsers()).toEqual([])
      expect(await secret.all()).toEqual([])
      expect(await provider.list()).toEqual([])
      expect(await memory.all()).toEqual([])
    } finally {
      await sql.close()
    }
  })
}

test.skipIf(!url)(
  "server startup refuses a newer registry schema without migrating earlier stores",
  async () => {
    await using database = await tmpDatabase()
    await using project = await tmpProject()
    const sql = new SQL(database.url)
    try {
      await sql`CREATE TABLE schema_migration (
        scope TEXT NOT NULL,
        version INTEGER NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (scope, version)
      )`
      await sql`INSERT INTO schema_migration (scope, version) VALUES ('registry', 999)`

      const server = Bun.spawn([process.execPath, path.join(import.meta.dir, "../src/main.ts")], {
        cwd: project.directory,
        env: {
          ...process.env,
          XONE_DATABASE_URL: database.url,
          XONE_HOST: "127.0.0.1",
          XONE_PORT: "0",
        },
        stdout: "ignore",
        stderr: "pipe",
        timeout: 8000,
      })
      const [exit, stderr] = await Promise.all([server.exited, new Response(server.stderr).text()])
      expect(exit).toBe(1)
      expect(stderr).toContain("'registry' is at version 999")
      expect(await sql`SELECT scope, version FROM schema_migration`).toEqual([{ scope: "registry", version: 999 }])
      expect(await sql`SELECT to_regclass('run') AS runs, to_regclass('agent') AS agents`).toEqual([
        { runs: null, agents: null },
      ])
    } finally {
      await sql.close()
    }
  },
  15000,
)

test.skipIf(!url)(
  "server startup requires bootstrap admin settings on an empty database",
  async () => {
    await using database = await tmpDatabase()
    await using project = await tmpProject()
    const server = Bun.spawn([process.execPath, path.join(import.meta.dir, "../src/main.ts")], {
      cwd: project.directory,
      env: {
        ...process.env,
        XONE_DATABASE_URL: database.url,
        XONE_HOST: "127.0.0.1",
        XONE_PORT: "0",
        XONE_BOOTSTRAP_ADMIN_EMAIL: "",
        XONE_BOOTSTRAP_ADMIN_PASSWORD: "",
      },
      stdout: "ignore",
      stderr: "pipe",
      timeout: 8000,
    })
    const [exit, stderr] = await Promise.all([server.exited, new Response(server.stderr).text()])
    expect(exit).toBe(1)
    expect(stderr).toContain("No accounts exist yet")
  },
  15000,
)
