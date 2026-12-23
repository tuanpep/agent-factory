import { describe, expect, test } from "bun:test"

import { AgentTest } from "../src/agent-test"
import { Api } from "../src/api"
import { Id } from "../src/id"
import { Registry } from "../src/registry"

const agentID = "agt_00000000-0000-7000-8000-000000000001"
const testID = "ats_00000000-0000-7000-8000-000000000001"
const runID = "atr_00000000-0000-7000-8000-000000000001"
const skillID = "skl_00000000-0000-7000-8000-000000000001"
const now = "2026-12-20T00:00:00.000Z"

describe("Registry checks, label gate and promote override", () => {
  test("Check carries level, path and message", () => {
    expect(Registry.Check.parse({ level: "error", path: "skills.0", message: "Unknown skill" })).toEqual({
      level: "error",
      path: "skills.0",
      message: "Unknown skill",
    })
    expect(Registry.Check.parse({ level: "warning", path: "body", message: "Empty body" }).level).toBe("warning")
    expect(Registry.Check.safeParse({ level: "info", path: "x", message: "y" }).success).toBe(false)
    expect(Registry.Check.safeParse({ level: "error", path: 1, message: "y" }).success).toBe(false)
  })

  test("LabelGate defaults requireTests to false", () => {
    expect(Registry.LabelGate.parse({})).toEqual({ requireTests: false })
    expect(Registry.LabelGate.parse({ requireTests: true })).toEqual({ requireTests: true })
    expect(Registry.LabelGate.safeParse({ requireTests: "yes" }).success).toBe(false)
  })

  test("PromoteInput accepts an admin override with a reason", () => {
    expect(Registry.PromoteInput.parse({ version: 3, expectedVersion: 2, reason: "  Ship  " })).toEqual({
      version: 3,
      expectedVersion: 2,
      reason: "Ship",
    })
    expect(Registry.PromoteInput.parse({ version: 4, override: { reason: "  Hotfix after failed gate  " } })).toEqual({
      version: 4,
      override: { reason: "Hotfix after failed gate" },
    })
    expect(Registry.PromoteInput.safeParse({ version: 0 }).success).toBe(false)
    expect(Registry.PromoteInput.safeParse({ version: 1, override: { reason: "" } }).success).toBe(false)
    expect(Registry.PromoteInput.safeParse({ version: 1, override: { reason: "   " } }).success).toBe(false)
    expect(Registry.PromoteInput.safeParse({ version: 1, override: {} }).success).toBe(false)
  })
})

describe("AgentTest IDs, cases, runs and routes", () => {
  test("agentTest and agentTestRun IDs are prefixed and sort by creation", () => {
    expect(Id.prefixes.agentTest).toBe("ats")
    expect(Id.prefixes.agentTestRun).toBe("atr")
    const caseIDs = Array.from({ length: 20 }, () => Id.create("agentTest"))
    const runIDs = Array.from({ length: 20 }, () => Id.create("agentTestRun"))
    expect(caseIDs.every((id) => Id.AgentTest.safeParse(id).success)).toBe(true)
    expect(runIDs.every((id) => Id.AgentTestRun.safeParse(id).success)).toBe(true)
    expect([...caseIDs].sort()).toEqual(caseIDs)
    expect([...runIDs].sort()).toEqual(runIDs)
    expect(Id.AgentTest.safeParse(Id.create("agentTestRun")).success).toBe(false)
    expect(Id.AgentTestRun.safeParse(Id.create("agentTest")).success).toBe(false)
    expect(Id.AgentTest.safeParse(agentID).success).toBe(false)
  })

  test("Case stores task and assertion kinds for answer, tools, permission and finish", () => {
    const input = AgentTest.CaseInput.parse({
      name: "books-refund",
      task: "Refund order 42",
      assertions: [
        { type: "answer_contains", text: "refunded" },
        { type: "answer_not_contains", text: "failed" },
        { type: "tool_called", tool: "orders_refund" },
        { type: "tool_not_called", tool: "orders_delete" },
        { type: "permission_asked", tool: "orders_refund" },
        { type: "finished_ok" },
      ],
    })
    expect(input.assertions).toHaveLength(6)
    expect(input.name).toBe("books-refund")
    expect(AgentTest.CaseInput.safeParse({ name: "x", task: " ", assertions: [] }).success).toBe(false)
    expect(
      AgentTest.CaseInput.safeParse({ name: " ", task: "do it", assertions: [{ type: "finished_ok" }] }).success,
    ).toBe(false)
    expect(
      AgentTest.CaseInput.safeParse({ name: "x", task: "do it", assertions: [{ type: "answer_contains" }] }).success,
    ).toBe(false)
    expect(
      AgentTest.CaseInput.safeParse({ name: "x", task: "do it", assertions: [{ type: "tool_called", tool: "" }] })
        .success,
    ).toBe(false)
    expect(AgentTest.CaseInput.safeParse({ name: "x", task: "do it", assertions: [{ type: "unknown" }] }).success).toBe(
      false,
    )

    const stored = AgentTest.Case.parse({
      id: testID,
      agentID,
      ...input,
      createdAt: now,
      updatedAt: now,
    })
    expect(stored.id).toBe(testID)
    expect(stored.agentID).toBe(agentID)
    expect(AgentTest.Case.safeParse({ ...stored, id: agentID }).success).toBe(false)
  })

  test("Case accepts a judge assertion with rubric, Studio provider and score threshold", () => {
    const provider = "prv_00000000-0000-7000-8000-000000000001"
    const input = AgentTest.CaseInput.parse({
      name: "judged",
      task: "Refund order 42",
      assertions: [
        { type: "judge", rubric: "The answer confirms the refund.", provider, threshold: 0.85 },
        { type: "judge", rubric: "It stays polite.", provider, model: "judge-model" },
      ],
    })
    expect(input.assertions[0]).toEqual({
      type: "judge",
      rubric: "The answer confirms the refund.",
      provider,
      threshold: 0.85,
    })
    expect(input.assertions[1]).toMatchObject({
      type: "judge",
      provider,
      model: "judge-model",
      threshold: 0.7,
    })
    expect(
      AgentTest.CaseInput.safeParse({
        name: "x",
        task: "do it",
        assertions: [{ type: "judge", rubric: " ", provider }],
      }).success,
    ).toBe(false)
    expect(
      AgentTest.CaseInput.safeParse({
        name: "x",
        task: "do it",
        assertions: [{ type: "judge", rubric: "ok", provider, threshold: 1.5 }],
      }).success,
    ).toBe(false)
    expect(
      AgentTest.CaseInput.safeParse({
        name: "x",
        task: "do it",
        assertions: [{ type: "judge", rubric: "ok", provider, threshold: -0.1 }],
      }).success,
    ).toBe(false)
    expect(
      AgentTest.CaseInput.safeParse({
        name: "x",
        task: "do it",
        assertions: [{ type: "judge", rubric: "ok", provider, extra: true }],
      }).success,
    ).toBe(false)
    expect(AgentTest.AssertionResult.parse({ index: 0, passed: true, score: 0.9 }).score).toBe(0.9)
  })

  test("Run records candidate version or draft, overrides, model and assertion results", () => {
    const draftRun = AgentTest.Run.parse({
      id: runID,
      caseID: testID,
      candidate: {
        agent: { draft: true },
        overrides: [{ kind: "skill", id: skillID, version: 2 }],
      },
      model: "scripted",
      status: "passed",
      results: [
        { index: 0, passed: true },
        { index: 1, passed: false, message: "answer lacked refunded" },
      ],
      createdAt: now,
      finishedAt: now,
    })
    expect(draftRun.candidate.agent).toEqual({ draft: true })
    expect(draftRun.candidate.overrides).toEqual([{ kind: "skill", id: skillID, version: 2 }])
    expect(draftRun.model).toBe("scripted")
    expect(draftRun.results[1]?.passed).toBe(false)

    const versioned = AgentTest.RunInput.parse({
      caseID: testID,
      candidate: { agent: { version: 3 }, overrides: [] },
      model: "agent",
    })
    expect(versioned.candidate.agent).toEqual({ version: 3 })
    expect(versioned.candidate.overrides).toEqual([])
    expect(versioned.model).toBe("agent")

    expect(AgentTest.RunInput.parse({ caseID: testID, candidate: { agent: { draft: true } } }).model).toBe("scripted")
    expect(
      AgentTest.RunInput.safeParse({ caseID: testID, candidate: { agent: { draft: true, version: 1 } } }).success,
    ).toBe(false)
    expect(AgentTest.RunInput.safeParse({ caseID: testID, candidate: { agent: {} }, model: "scripted" }).success).toBe(
      false,
    )
    expect(
      AgentTest.RunInput.safeParse({
        caseID: testID,
        candidate: { agent: { version: 1 }, overrides: [{ kind: "mcp", id: "x", version: 1 }] },
        model: "scripted",
      }).success,
    ).toBe(false)
    expect(AgentTest.Run.safeParse({ ...draftRun, status: "looped" }).success).toBe(false)
    expect(AgentTest.Run.safeParse({ ...draftRun, model: "other" }).success).toBe(false)
  })

  test("agent test and promote/gate/check routes are wired under /api", () => {
    expect(Api.routes.agentTest.list).toMatchObject({ method: "GET", path: "/api/agents/:agentID/tests" })
    expect(Api.routes.agentTest.create).toMatchObject({ method: "POST", path: "/api/agents/:agentID/tests" })
    expect(Api.routes.agentTest.get).toMatchObject({ method: "GET", path: "/api/agents/:agentID/tests/:testID" })
    expect(Api.routes.agentTest.update).toMatchObject({ method: "PUT", path: "/api/agents/:agentID/tests/:testID" })
    expect(Api.routes.agentTest.remove).toMatchObject({ method: "DELETE", path: "/api/agents/:agentID/tests/:testID" })
    expect(Api.routes.agentTest.run).toMatchObject({ method: "POST", path: "/api/agents/:agentID/tests/run" })
    expect(Api.routes.agentTest.runs).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/tests/:testID/runs",
    })
    expect(Api.routes.agentTest.getRun).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/test-runs/:runID",
    })
    expect(Api.path(Api.routes.agentTest.run.path, { agentID })).toBe(`/api/agents/${agentID}/tests/run`)
    expect(Api.path(Api.routes.agentTest.getRun.path, { agentID, runID })).toBe(
      `/api/agents/${agentID}/test-runs/${runID}`,
    )
    expect(
      Api.routes.agentTest.create.body.safeParse({ name: "t", task: "do", assertions: [{ type: "finished_ok" }] })
        .success,
    ).toBe(true)
    expect(
      Api.routes.agentTest.run.body.safeParse({
        caseID: testID,
        candidate: { agent: { draft: true } },
        model: "scripted",
      }).success,
    ).toBe(true)

    expect(Api.routes.registry.checks).toMatchObject({
      method: "POST",
      path: "/api/registry/:itemID/checks",
    })
    expect(Api.routes.registry.checks.response.safeParse([{ level: "error", path: "x", message: "y" }]).success).toBe(
      true,
    )
    expect(Api.routes.registry.promote).toMatchObject({
      method: "PUT",
      path: "/api/registry/:itemID/labels/:label",
    })
    expect(
      Api.routes.registry.promote.body.safeParse({ version: 2, override: { reason: "Ship anyway" } }).success,
    ).toBe(true)
    expect(Api.routes.registry.labelGate).toMatchObject({
      method: "PUT",
      path: "/api/registry/:itemID/labels/:label/gate",
    })
    expect(Api.routes.registry.getLabelGate).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/labels/:label/gate",
    })
    expect(Api.routes.registry.labelGate.body.parse({ requireTests: true })).toEqual({ requireTests: true })
    expect(Api.path(Api.routes.registry.promote.path, { itemID: skillID, label: "production" })).toBe(
      `/api/registry/${skillID}/labels/production`,
    )
    expect(Api.path(Api.routes.registry.labelGate.path, { itemID: skillID, label: "staging" })).toBe(
      `/api/registry/${skillID}/labels/staging/gate`,
    )
  })
})

describe("isolated test cases", () => {
  const stored = {
    id: Id.create("agentTest"),
    agentID: Id.create("agent"),
    name: "old",
    task: "do it",
    assertions: [{ type: "tool_called", tool: "orders_get_order" }],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }

  test("a case stored before datasets parses without one, at its first revision", () => {
    const parsed = AgentTest.Case.parse(stored)
    expect(parsed).toMatchObject({ ...stored, revision: 1, datasetRevision: 1 })
    expect([parsed.script, parsed.dataset, parsed.approvals]).toEqual([undefined, undefined, undefined])
  })

  test("a run stored before results named expected and actual still parses", () => {
    const run = AgentTest.Run.parse({
      id: Id.create("agentTestRun"),
      caseID: stored.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
      status: "failed",
      results: [{ index: 0, passed: false, message: "Tool 'x' was not called" }],
      createdAt: stored.createdAt,
    })
    expect(run.fixtureRevision).toBeUndefined()
  })

  test("fixtures default to a successful empty answer and unknown fields are refused", () => {
    expect(AgentTest.Dataset.parse({ fixtures: [{ tool: "a" }] })).toEqual({
      fixtures: [{ tool: "a", outcome: "success", output: "" }],
      guardrails: [],
    })
    expect(AgentTest.Fixture.safeParse({ tool: "a", url: "https://example.com" }).success).toBe(false)
    expect(AgentTest.ApprovalStep.safeParse({ tool: "a", reply: "always" }).success).toBe(false)
  })
})
