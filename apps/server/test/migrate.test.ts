import { SQL } from "bun"
import { expect, test } from "bun:test"
import path from "node:path"

import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"

const stores = {
  run: PostgresStore.connect,
  agent: PostgresAgentStore.connect,
  registry: PostgresRegistryStore.connect,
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
      ])
      const runs = PostgresStore.connect(sql)
      const agents = PostgresAgentStore.connect(sql)
      const registry = PostgresRegistryStore.connect(sql)

      await connect(sql).close()
      expect(await runs.list()).toEqual([])
      expect(await agents.list()).toEqual([])
      expect(await registry.list()).toEqual([])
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
          XONE_CONFIG: path.join(project.directory, "xone.json"),
          XONE_DATABASE_URL: database.url,
          OPENAI_API_KEY: "sk-test",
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
