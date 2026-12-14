export * as PostgresAgentStore from "./postgres"

import { AgentSpec } from "@xone/contracts/agent-spec"
import { SQL } from "bun"

import type { AgentStore } from "../agent-store"

/** Connects, creates the table if it is missing, and returns the store. */
export async function open(url: string): Promise<AgentStore.Store> {
  const sql = new SQL(url)
  // The lock keeps two servers starting together from racing on CREATE TABLE.
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('xone.migrate'))`
    await tx`CREATE TABLE IF NOT EXISTS agent (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      spec       JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`
    await tx`CREATE UNIQUE INDEX IF NOT EXISTS agent_name ON agent (lower(name))`
  })

  return {
    async list() {
      const rows: { spec: unknown }[] = await sql`SELECT spec FROM agent ORDER BY created_at, id`
      return rows.map((row) => AgentSpec.Info.parse(row.spec))
    },
    async create(spec) {
      await sql`INSERT INTO agent (id, name, spec) VALUES (${spec.id}, ${spec.name}, ${spec}::jsonb)`
    },
    async update(spec) {
      await sql`UPDATE agent SET name = ${spec.name}, spec = ${spec}::jsonb, updated_at = now() WHERE id = ${spec.id}`
    },
    async remove(id) {
      await sql`DELETE FROM agent WHERE id = ${id}`
    },
    close: () => sql.close(),
  }
}
