export * as PostgresAgentTestStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentTest } from "@xone/contracts/agent-test"
import { SharedExample } from "@xone/contracts/shared-example"
import { SQL } from "bun"

import { DEFAULT_KEEP_LAST, MAX_EXAMPLES, retainCount, type CreateRunOptions, type Store } from "../agent-test-store"

const STEPS = [
  `CREATE TABLE agent_test_case (
      id         TEXT COLLATE "C" PRIMARY KEY,
      agent_id   TEXT COLLATE "C" NOT NULL,
      info       JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX agent_test_case_agent ON agent_test_case (agent_id, id);

    CREATE TABLE agent_test_run (
      id         TEXT COLLATE "C" PRIMARY KEY,
      case_id    TEXT COLLATE "C" NOT NULL REFERENCES agent_test_case (id) ON DELETE CASCADE,
      agent_id   TEXT COLLATE "C" NOT NULL,
      info       JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX agent_test_run_case ON agent_test_run (case_id, created_at DESC, id DESC);
    CREATE INDEX agent_test_run_agent ON agent_test_run (agent_id, id);`,
  `CREATE TABLE agent_shared_example (
      id       TEXT COLLATE "C" PRIMARY KEY,
      agent_id TEXT COLLATE "C" NOT NULL,
      info     JSONB NOT NULL
    );
    CREATE INDEX agent_shared_example_agent ON agent_shared_example (agent_id, id DESC);`,
]

export const migration: Migrations.Plan = { scope: "agent_test", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface CaseRow {
  info: string
}

interface RunRow {
  info: string
}

function readCase(row: CaseRow): AgentTest.Case {
  return AgentTest.Case.parse(JSON.parse(row.info))
}

function readRun(row: RunRow): AgentTest.Run {
  return AgentTest.Run.parse(JSON.parse(row.info))
}

export function connect(sql: SQL): Store {
  const caseColumns = sql`info::text AS info`
  const runColumns = sql`info::text AS info`
  const trimRuns = async (caseID: string, keepLast: number | undefined) => {
    const keep = retainCount(keepLast)
    await sql`DELETE FROM agent_test_run
      WHERE case_id = ${caseID}
        AND id NOT IN (
          SELECT id FROM agent_test_run
          WHERE case_id = ${caseID}
          ORDER BY created_at DESC, id DESC
          LIMIT ${keep}
        )`
  }
  return {
    async listCases(agentID) {
      const rows = await sql<CaseRow[]>`SELECT ${caseColumns} FROM agent_test_case
        WHERE agent_id = ${agentID} ORDER BY id`
      return rows.map(readCase)
    },
    async getCase(agentID, caseID) {
      const rows = await sql<CaseRow[]>`SELECT ${caseColumns} FROM agent_test_case
        WHERE agent_id = ${agentID} AND id = ${caseID}`
      return rows[0] ? readCase(rows[0]) : undefined
    },
    async createCase(record) {
      await sql`INSERT INTO agent_test_case (id, agent_id, info, created_at, updated_at)
        VALUES (${record.id}, ${record.agentID}, ${JSON.stringify(record)}::text::jsonb,
          ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)`
      return record
    },
    async updateCase(record) {
      const rows: unknown[] = await sql`UPDATE agent_test_case
        SET info = ${JSON.stringify(record)}::text::jsonb, updated_at = ${record.updatedAt}::timestamptz
        WHERE agent_id = ${record.agentID} AND id = ${record.id}
        RETURNING id`
      return rows.length > 0 ? record : undefined
    },
    async removeCase(agentID, caseID) {
      const rows: unknown[] =
        await sql`DELETE FROM agent_test_case WHERE agent_id = ${agentID} AND id = ${caseID} RETURNING id`
      return rows.length > 0
    },
    async removeRun(agentID, runID) {
      await sql`DELETE FROM agent_test_run WHERE agent_id = ${agentID} AND id = ${runID}`
    },
    async listRuns(agentID, caseID) {
      const rows = await sql<RunRow[]>`SELECT ${runColumns} FROM agent_test_run
        WHERE agent_id = ${agentID} AND case_id = ${caseID}
        ORDER BY created_at DESC, id DESC`
      return rows.map(readRun)
    },
    async getRun(agentID, runID) {
      const rows = await sql<RunRow[]>`SELECT ${runColumns} FROM agent_test_run
        WHERE agent_id = ${agentID} AND id = ${runID}`
      return rows[0] ? readRun(rows[0]) : undefined
    },
    async createRun(agentID, run, options: CreateRunOptions = {}) {
      await sql`INSERT INTO agent_test_run (id, case_id, agent_id, info, created_at)
        VALUES (${run.id}, ${run.caseID}, ${agentID}, ${JSON.stringify(run)}::text::jsonb,
          ${run.createdAt}::timestamptz)`
      await trimRuns(run.caseID, options.keepLast ?? DEFAULT_KEEP_LAST)
      const stored = await sql<RunRow[]>`SELECT ${runColumns} FROM agent_test_run
        WHERE agent_id = ${agentID} AND id = ${run.id}`
      return stored[0] ? readRun(stored[0]) : run
    },
    async updateRun(agentID, run) {
      const rows: unknown[] = await sql`UPDATE agent_test_run
        SET info = ${JSON.stringify(run)}::text::jsonb
        WHERE agent_id = ${agentID} AND id = ${run.id} AND case_id = ${run.caseID}
        RETURNING id`
      return rows.length > 0 ? run : undefined
    },
    async listExamples(agentID) {
      const rows = await sql<CaseRow[]>`SELECT info::text AS info FROM agent_shared_example
        WHERE agent_id = ${agentID} ORDER BY id DESC`
      return rows.map((row) => SharedExample.Info.parse(JSON.parse(row.info)))
    },
    async createExample(example) {
      await sql`INSERT INTO agent_shared_example (id, agent_id, info)
        VALUES (${example.id}, ${example.agentID}, ${JSON.stringify(example)}::text::jsonb)`
      await sql`DELETE FROM agent_shared_example
        WHERE agent_id = ${example.agentID}
          AND id NOT IN (
            SELECT id FROM agent_shared_example WHERE agent_id = ${example.agentID}
            ORDER BY id DESC LIMIT ${MAX_EXAMPLES}
          )`
      return example
    },
    async removeExample(agentID, exampleID) {
      const rows: unknown[] = await sql`DELETE FROM agent_shared_example
        WHERE agent_id = ${agentID} AND id = ${exampleID} RETURNING id`
      return rows.length > 0
    },
    async removeForAgent(agentID) {
      await sql`DELETE FROM agent_shared_example WHERE agent_id = ${agentID}`
      await sql`DELETE FROM agent_test_case WHERE agent_id = ${agentID}`
    },
    close: async () => {},
  }
}
