import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Run } from "../src/run"
import { Session } from "../src/session"

const agentID = "agt_00000000-0000-7000-8000-000000000001"
const subagentID = "agt_00000000-0000-7000-8000-000000000002"

describe("AgentSpec labels and subagent refs", () => {
  test("labels accept lowercase slugs and reject other names", () => {
    for (const label of ["production", "staging", "team-finance", "2-canary"]) {
      expect(AgentSpec.Label.parse(label)).toBe(label)
    }
    for (const label of ["", "Production", "has space", "team_finance", "x".repeat(41)]) {
      expect(AgentSpec.Label.safeParse(label).success).toBe(false)
    }
  })

  test("subagents accept a bare ID, a label ref or a version ref", () => {
    const spec = AgentSpec.Info.parse({
      id: agentID,
      name: "coordinator",
      subagents: [subagentID, { agent: subagentID, label: "production" }, { agent: subagentID, version: 3 }],
    })
    expect(spec.subagents).toEqual([
      subagentID,
      { agent: subagentID, label: "production" },
      { agent: subagentID, version: 3 },
    ])
  })

  test("subagent refs reject both selectors, unknown keys and invalid values", () => {
    for (const subagents of [
      [{ agent: subagentID, label: "production", version: 3 }],
      [{ agent: subagentID }],
      [{ agent: subagentID, label: "Production" }],
      [{ agent: subagentID, version: 0 }],
      [{ agent: subagentID, label: "production", extra: true }],
      [{ id: subagentID, label: "production" }],
      ["helper"],
    ]) {
      expect(AgentSpec.Info.safeParse({ id: agentID, name: "coordinator", subagents }).success).toBe(false)
    }
  })
})

describe("AgentSpec draft and release shapes", () => {
  const spec = { id: agentID, name: "researcher" }

  test("a draft carries its revision, hash, spec and validation errors", () => {
    const draft = AgentSpec.Draft.parse({
      agentID,
      revision: 2,
      hash: "sha256:abc",
      spec,
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-15T00:00:00.000Z",
    })
    expect(draft.spec.name).toBe("researcher")
    expect(draft.errors).toEqual([])
    expect(AgentSpec.Draft.safeParse({ ...draft, revision: 0 }).success).toBe(false)
    expect(AgentSpec.Draft.safeParse({ ...draft, agentID: "agt_bad", spec }).success).toBe(false)
  })

  test("saving a draft accepts an optional expected revision", () => {
    expect(AgentSpec.SaveDraftInput.parse({ name: "researcher", expectedRevision: 2 }).expectedRevision).toBe(2)
    expect(AgentSpec.SaveDraftInput.safeParse({ name: "researcher", expectedRevision: 0 }).success).toBe(false)
    expect(AgentSpec.SaveDraftInput.safeParse({ name: "researcher", tools: [{ mcp: subagentID }] }).success).toBe(false)
  })

  test("publish and promote inputs carry compare-and-set fields", () => {
    expect(AgentSpec.PublishInput.parse({})).toEqual({})
    expect(AgentSpec.PublishInput.parse({ changelog: "  New prompt  " }).changelog).toBe("New prompt")
    expect(AgentSpec.PublishInput.safeParse({ changelog: "x".repeat(501) }).success).toBe(false)
    expect(AgentSpec.PublishInput.safeParse({ expectedDraftRevision: 0 }).success).toBe(false)
    expect(AgentSpec.PromoteInput.parse({ version: 3, expectedVersion: 2, reason: "  Tested  " })).toMatchObject({
      version: 3,
      expectedVersion: 2,
      reason: "Tested",
    })
    expect(AgentSpec.PromoteInput.safeParse({ version: 0 }).success).toBe(false)
    expect(AgentSpec.PromoteInput.safeParse({ version: 3, expectedVersion: 0 }).success).toBe(false)
  })

  test("version summaries and a label pointer expose release state", () => {
    const summary = {
      agentID,
      version: 2,
      hash: "sha256:def",
      changelog: null,
      author: "usr_00000000-0000-7000-8000-000000000001",
      createdAt: "2026-12-14T00:00:00.000Z",
    }
    expect(AgentSpec.VersionSummary.parse(summary)).not.toHaveProperty("deprecatedAt")
    expect(AgentSpec.VersionSummary.parse({ ...summary, deprecatedAt: null }).deprecatedAt).toBeNull()
    expect(AgentSpec.VersionSummary.parse({ ...summary, deprecatedAt: "2026-12-15T00:00:00.000Z" }).deprecatedAt).toBe(
      "2026-12-15T00:00:00.000Z",
    )
    expect(AgentSpec.LabelTarget.parse({ label: "production", version: 2 })).toEqual({
      label: "production",
      version: 2,
    })
    expect(AgentSpec.LabelTarget.safeParse({ label: "Production", version: 2 }).success).toBe(false)
    expect(AgentSpec.LabelTarget.safeParse({ label: "production", version: 0 }).success).toBe(false)
  })
})

describe("Agent release routes", () => {
  const version = {
    agentID,
    version: 2,
    hash: "sha256:def",
    changelog: null,
    deprecatedAt: null,
    author: "usr_00000000-0000-7000-8000-000000000001",
    createdAt: "2026-12-14T00:00:00.000Z",
    spec: { id: agentID, name: "researcher" },
  }

  test("draft routes read and save the draft under the agent ID", () => {
    expect(Api.routes.agent.draft).toMatchObject({ method: "GET", path: "/api/agents/:agentID/draft" })
    expect(Api.routes.agent.saveDraft).toMatchObject({ method: "PUT", path: "/api/agents/:agentID/draft" })
    expect(Api.routes.agent.saveDraft.body).toBe(AgentSpec.SaveDraftInput)
    expect(Api.routes.agent.draft.response).toBe(AgentSpec.Draft)
    expect(Api.routes.agent.saveDraft.response).toBe(AgentSpec.Draft)
  })

  test("publish, promote and deprecate routes are wired with their inputs and version responses", () => {
    expect(Api.routes.agent.publish).toMatchObject({ method: "POST", path: "/api/agents/:agentID/versions" })
    expect(Api.routes.agent.publish.body).toBe(AgentSpec.PublishInput)
    expect(Api.routes.agent.promote).toMatchObject({
      method: "PUT",
      path: "/api/agents/:agentID/labels/:label",
    })
    expect(Api.routes.agent.promote.body).toBe(AgentSpec.PromoteInput)
    expect(Api.routes.agent.deprecate).toMatchObject({
      method: "POST",
      path: "/api/agents/:agentID/versions/:version/deprecate",
    })
    expect(Api.routes.agent.publish.response.safeParse(version).success).toBe(true)
    expect(Api.routes.agent.deprecate.response.safeParse(version).success).toBe(true)
    expect(Api.routes.agent.promote.response.safeParse({ label: "production", version: 2 }).success).toBe(true)
    expect(Api.path(Api.routes.agent.promote.path, { agentID, label: "production" })).toBe(
      `/api/agents/${agentID}/labels/production`,
    )
    expect(Api.path(Api.routes.agent.deprecate.path, { agentID, version: "2" })).toBe(
      `/api/agents/${agentID}/versions/2/deprecate`,
    )
  })
})

describe("Session and Run version selection", () => {
  const session = {
    id: "ses_1",
    agentID,
    agent: "researcher",
    title: "Research",
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
    lastRunID: null,
  }

  test("Session.Info keeps old sessions without agentVersion and parses a pinned version", () => {
    expect(Session.Info.parse(session)).not.toHaveProperty("agentVersion")
    expect(Session.Info.parse({ ...session, agentVersion: 3 }).agentVersion).toBe(3)
    expect(Session.Info.safeParse({ ...session, agentVersion: 0 }).success).toBe(false)
  })

  test("Session.CreateInput accepts an optional label or version", () => {
    expect(Session.CreateInput.parse({}).label).toBeUndefined()
    expect(Session.CreateInput.parse({ agentID, label: "production" }).label).toBe("production")
    expect(Session.CreateInput.parse({ agentID, version: 3 }).version).toBe(3)
    expect(Session.CreateInput.safeParse({ agentID, label: "production", version: 3 }).success).toBe(false)
    expect(Session.CreateInput.safeParse({ agentID, label: "Production" }).success).toBe(false)
    expect(Session.CreateInput.safeParse({ agentID, version: 0 }).success).toBe(false)
  })

  test("Run.CreateInput accepts an optional label or version", () => {
    expect(Run.CreateInput.parse({ task: "read", agentID, label: "staging" }).label).toBe("staging")
    expect(Run.CreateInput.parse({ task: "read", agentID, version: 4 }).version).toBe(4)
    expect(Run.CreateInput.safeParse({ task: "read", agentID, label: "staging", version: 4 }).success).toBe(false)
    expect(Run.CreateInput.safeParse({ task: "read", agentID, label: "Staging" }).success).toBe(false)
    expect(Run.CreateInput.safeParse({ task: "read", agentID, version: 0 }).success).toBe(false)
  })

  test("Run.CreateInput accepts a draft selector only on its own", () => {
    expect(Run.CreateInput.parse({ task: "read", agentID, draft: true }).draft).toBe(true)
    expect(Run.CreateInput.parse({ task: "read", agentID, draft: false }).draft).toBe(false)
    expect(Run.CreateInput.safeParse({ task: "read", agentID, draft: true, label: "staging" }).success).toBe(false)
    expect(Run.CreateInput.safeParse({ task: "read", agentID, draft: true, version: 4 }).success).toBe(false)
    expect(Run.CreateInput.safeParse({ task: "read", agentID, draft: "yes" }).success).toBe(false)
  })
})
