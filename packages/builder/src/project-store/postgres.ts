export * as PostgresProjectStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import type { Project } from "@xone/contracts/project"
import { SQL } from "bun"

import type { LinkRecord, MemberRecord, Store } from "../project-store"

const STEPS = [
  `CREATE TABLE project (
     id   TEXT COLLATE "C" PRIMARY KEY,
     data JSON NOT NULL
   );
   CREATE TABLE project_member (
     project_id TEXT COLLATE "C" NOT NULL REFERENCES project (id) ON DELETE CASCADE,
     user_id    TEXT COLLATE "C" NOT NULL,
     role       TEXT NOT NULL CHECK (role IN ('owner', 'member')),
     added_at   TEXT COLLATE "C" NOT NULL,
     PRIMARY KEY (project_id, user_id)
   );
   CREATE TABLE project_session (
     session_id TEXT COLLATE "C" PRIMARY KEY,
     project_id TEXT COLLATE "C" NOT NULL REFERENCES project (id) ON DELETE CASCADE
   );`,
]

export const migration: Migrations.Plan = { scope: "project", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  return {
    async load() {
      const [projects, members, links] = await Promise.all([
        sql<{ data: string }[]>`SELECT data::text AS data FROM project ORDER BY id`,
        sql<MemberRecord[]>`SELECT project_id AS "projectID", user_id AS "userID", role, added_at AS "addedAt"
          FROM project_member`,
        sql<LinkRecord[]>`SELECT session_id AS "sessionID", project_id AS "projectID" FROM project_session`,
      ])
      return {
        projects: projects.map((row) => JSON.parse(row.data) as Project.Info),
        members: [...members],
        links: [...links],
      }
    },
    async save(project) {
      await sql`INSERT INTO project (id, data) VALUES (${project.id}, ${JSON.stringify(project)}::text::json)
        ON CONFLICT (id) DO UPDATE SET data = excluded.data`
    },
    async putMember(member) {
      await sql`INSERT INTO project_member (project_id, user_id, role, added_at)
        VALUES (${member.projectID}, ${member.userID}, ${member.role}, ${member.addedAt})
        ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role`
    },
    async removeMember(projectID, userID) {
      await sql`DELETE FROM project_member WHERE project_id = ${projectID} AND user_id = ${userID}`
    },
    async link(link) {
      await sql`INSERT INTO project_session (session_id, project_id) VALUES (${link.sessionID}, ${link.projectID})
        ON CONFLICT (session_id) DO NOTHING`
    },
    async unlink(sessionID) {
      await sql`DELETE FROM project_session WHERE session_id = ${sessionID}`
    },
    close: async () => {},
  }
}
