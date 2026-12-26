export * as PostgresChangeStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import type { ChangeStore } from "../change-store"

const STEPS = [
  `CREATE TABLE definition_change (
      one_row BOOLEAN PRIMARY KEY DEFAULT true CHECK (one_row),
      stamp   BIGINT NOT NULL
    );
  INSERT INTO definition_change (stamp) VALUES (0);`,
]

export const migration: Migrations.Plan = { scope: "definition_change", steps: STEPS }

export async function open(url: string): Promise<ChangeStore.Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

/** `close` does nothing: the caller owns the connection. */
export function connect(sql: SQL): ChangeStore.Store {
  return {
    async stamp() {
      const [row]: { stamp: string }[] = await sql`SELECT stamp::text AS stamp FROM definition_change`
      return Number(row!.stamp)
    },
    async mark() {
      const [row]: { stamp: string }[] =
        await sql`UPDATE definition_change SET stamp = stamp + 1 RETURNING stamp::text AS stamp`
      return Number(row!.stamp)
    },
    close: async () => {},
  }
}
