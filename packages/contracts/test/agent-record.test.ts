import { describe, expect, test } from "bun:test"

import { AgentRecord } from "../src/agent-record"
import { Api } from "../src/api"
import { Id } from "../src/id"
import { Settings } from "../src/settings"

describe("AgentRecord contracts", () => {
  test("parses a backfilled company record", () => {
    const agentID = Id.create("agent")
    const ownerID = Id.create("user")
    expect(
      AgentRecord.Info.parse({
        agentID,
        scope: "company",
        state: "active",
        ownerID,
        backupOwnerID: null,
        teamID: null,
        purpose: "",
        riskTier: null,
        actsAs: "user",
        principalID: null,
        ownerConfirmedAt: null,
        lastReviewedAt: null,
        reviewDue: null,
        lastUsedAt: null,
        revision: 1,
      }),
    ).toMatchObject({ agentID, ownerID, ownerConfirmedAt: null, state: "active" })
  })

  test("reads a record through the agent routes", () => {
    expect(Api.routes.agent.record).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/record",
      response: AgentRecord.Info,
    })
    expect(Api.routes.agent.records).toMatchObject({
      method: "GET",
      path: "/api/agent-records",
      response: AgentRecord.Info.array(),
    })
  })

  test("governance mode defaults to observe", () => {
    expect(Settings.Info.parse({}).governance).toEqual({ mode: "observe" })
    expect(Settings.Info.parse({ governance: { mode: "enforce" } }).governance.mode).toBe("enforce")
  })
})
