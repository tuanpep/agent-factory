/** AGE-141: long waits and spending limits among a team lead's exceptions. */
import { expect, test } from "bun:test"

import { Store } from "@xone/agent/store"
import type { AgentRecord } from "@xone/contracts/agent-record"
import { Id } from "@xone/contracts/id"

import { AgentRecords } from "../src/agent-records"
import { AuditStore } from "../src/audit-store"
import { TeamView } from "../src/team-view"
import { WorkspaceStore } from "../src/workspace-store"

test("open requests older than four hours and limits close to being reached are exceptions", async () => {
  const now = Date.parse("2027-01-15T12:00:00.000Z")
  const workspaces = WorkspaceStore.memory()
  const stamp = "2027-01-01T00:00:00.000Z"
  const workspaceID = Id.create("workspace")
  const teamID = Id.create("team")
  const lead = { id: Id.create("user"), name: "Lead", email: "lead@example.test", role: "contributor" as const }
  await workspaces.create({
    id: workspaceID,
    slug: "default",
    name: "Default",
    state: "active",
    settings: {},
    createdAt: stamp,
    updatedAt: stamp,
  })
  await workspaces.createTeam({
    id: teamID,
    workspaceID,
    name: "Ops",
    grant: "viewer",
    createdAt: stamp,
    updatedAt: stamp,
  })
  await workspaces.putTeamMember({ teamID, userID: lead.id, role: "lead" })
  const record: AgentRecord.Info = {
    ...AgentRecords.proposed({ agentID: Id.create("agent"), published: true, ownerID: null }),
    scope: "team",
    teamID,
  }
  const wait = (id: string, createdAt: string) => ({
    id,
    runID: "run_1",
    createdAt,
    expiresAt: "2027-02-01T00:00:00.000Z",
  })
  const view = TeamView.create({
    workspaces,
    teams: () => [{ id: teamID, memberIDs: [lead.id] }],
    records: () => [record],
    grantedTo: () => [],
    agentName: () => "ops",
    accounts: async () => [],
    facts: async () => ({ generatedAt: stamp, items: [], truncated: false }),
    runs: {
      waits: (async () => [
        wait("old", "2027-01-15T01:00:00.000Z"),
        wait("new", "2027-01-15T11:00:00.000Z"),
      ]) as unknown as Store.Store["waits"],
      get: (async () => ({ agentID: record.agentID })) as unknown as Store.Store["get"],
    },
    spendWarnings: async () => [
      { key: "a", scope: "team", id: teamID, window: "month", spent: 9, limit: 10, recipients: [] },
      { key: "b", scope: "agent", id: record.agentID, window: "day", spent: 9, limit: 10, recipients: [] },
      { key: "c", scope: "company", window: "day", spent: 9, limit: 10, recipients: [] },
    ],
    audit: AuditStore.memory(),
    now: () => now,
  })
  const seen = await view.overview(teamID, {}, lead)
  expect(seen?.month).toBe("2027-01")
  expect(seen?.exceptions).toEqual([
    { kind: "long_wait", agentID: record.agentID, name: "ops", count: 1, at: "2027-01-15T01:00:00.000Z" },
    { kind: "spend", name: "Ops", count: 1 },
    { kind: "spend", agentID: record.agentID, name: "ops", count: 1 },
  ])
})
