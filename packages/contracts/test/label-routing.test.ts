import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Session } from "../src/session"

const agentID = "agt_00000000-0000-7000-8000-000000000001"

describe("AgentSpec label routing", () => {
  test("routing accepts positive weight slugs and rejects invalid weights", () => {
    expect(AgentSpec.LabelRouting.parse({ production: 90, canary: 10 })).toEqual({ production: 90, canary: 10 })
    for (const routing of [{ production: 0 }, { production: -1 }, { production: 1.5 }, { Production: 10 }, { "": 1 }]) {
      expect(AgentSpec.LabelRouting.safeParse(routing).success).toBe(false)
    }
  })

  test("promote inputs carry an optional non-negative routing weight", () => {
    expect(AgentSpec.PromoteInput.parse({ version: 2 })).not.toHaveProperty("weight")
    expect(AgentSpec.PromoteInput.parse({ version: 2, weight: 10 })).toEqual({ version: 2, weight: 10 })
    expect(AgentSpec.PromoteInput.parse({ version: 2, weight: 0 }).weight).toBe(0)
    expect(AgentSpec.PromoteInput.safeParse({ version: 2, weight: -1 }).success).toBe(false)
    expect(AgentSpec.PromoteInput.safeParse({ version: 2, weight: 1.5 }).success).toBe(false)
  })

  test("draft and detail expose routing weights when set", () => {
    const draft = AgentSpec.Draft.parse({
      agentID,
      revision: 1,
      hash: "sha256:abc",
      spec: { id: agentID, name: "writer" },
      labels: { production: 1 },
      routing: { production: 90, canary: 10 },
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    })
    expect(draft.routing).toEqual({ production: 90, canary: 10 })
    const detail = AgentSpec.Detail.parse({
      spec: { id: agentID, name: "writer" },
      errors: [],
      revision: 1,
      routing: { production: 90, canary: 10 },
    })
    expect(detail.routing).toEqual({ production: 90, canary: 10 })
    expect(AgentSpec.Draft.parse({ ...draft, routing: undefined }).routing).toBeUndefined()
  })
})

describe("Session label split", () => {
  test("session info records the label split chosen at start", () => {
    const base = {
      id: "session_one",
      agentID,
      agent: "writer",
      title: "Hi",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
      lastRunID: null,
    }
    expect(Session.Info.parse({ ...base, label: "canary" }).label).toBe("canary")
    expect(Session.Info.parse(base)).not.toHaveProperty("label")
  })
})
