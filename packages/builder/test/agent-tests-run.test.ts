import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { AgentTest } from "@xone/contracts/agent-test"
import { Provider } from "@xone/contracts/provider"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { AgentTestStore } from "../src/agent-test-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ReleaseGate } from "../src/release-gate"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { ToolboxStore } from "../src/toolbox-store"

const admin = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@example.com",
  name: "Admin",
  role: "admin" as const,
}

function keyring(): SecretBox.Keyring {
  return { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } }
}

function getOrderOperation() {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    fixed: { query: {} },
    response: { select: ["id"], maxBytes: 2000 },
    risk: "read" as const,
  }
}

function serve() {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const id = decodeURIComponent(url.pathname.slice("/orders/".length))
      return Response.json({ id })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-tests-run-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  const agentTests = AgentTestStore.memory()
  const secretStore = SecretStore.memory()
  const scripted = ScriptedModel.create(script)
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    runs: Store.memory(),
    agentTests,
    env: {},
    secretStore,
    secretKeyring: keyring(),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
  })
  return {
    builder,
    agentTests,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function createdItem(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(Registry.Input.parse(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

describe("agent test runs against a candidate", () => {
  test("runs a draft case with the scripted model, evaluates assertions, and never publishes", async () => {
    await using ctx = await setup([{ text: "Order 42 is refunded." }])
    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "refunds",
      description: "How to refund.",
      spec: { body: "Always confirm the order id." },
    })
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "cashier", prompt: "Help with orders.", skills: [skill.id] }),
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const beforeVersions = (await ctx.builder.agents.versions(agent.spec.id))!.map((entry) => entry.version)
    const beforeSkillVersions = (await ctx.builder.registry.versions(skill.id))!.map((entry) => entry.version)
    const beforeSkillLabels = (ctx.builder.registry.get(skill.id) as { labels?: Record<string, number> }).labels ?? {}

    const created = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "refund-ok",
      task: "Refund order 42",
      assertions: [
        { type: "finished_ok" },
        { type: "answer_contains", text: "refunded" },
        { type: "answer_not_contains", text: "failed" },
      ],
    })
    if (!created || "errors" in created) throw new Error(JSON.stringify(created))
    expect(created.agentID).toBe(agent.spec.id)
    expect(await ctx.builder.agentTests.list(agent.spec.id)).toEqual([created])

    const run = await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: created.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
    })
    if (!run || "errors" in run) throw new Error(JSON.stringify(run))
    expect(run).toMatchObject({
      caseID: created.id,
      model: "scripted",
      status: "passed",
      candidate: { agent: { draft: true }, overrides: [] },
    })
    expect(run.results.every((result) => result.passed)).toBe(true)
    expect(run.finishedAt).toEqual(expect.any(String))
    expect(await ctx.builder.agentTests.getRun(agent.spec.id, run.id)).toEqual(run)
    expect(await ctx.builder.agentTests.runs(agent.spec.id, created.id)).toEqual([run])

    // Candidate evaluation must not publish a new agent or skill version or move any label.
    expect((await ctx.builder.agents.versions(agent.spec.id))!.map((entry) => entry.version)).toEqual(beforeVersions)
    expect((await ctx.builder.registry.versions(skill.id))!.map((entry) => entry.version)).toEqual(beforeSkillVersions)
    expect((ctx.builder.registry.get(skill.id) as { labels?: Record<string, number> }).labels ?? {}).toEqual(
      beforeSkillLabels,
    )
  })

  test("part overrides compile a skill at a pinned version without changing the live draft", async () => {
    await using ctx = await setup([{ text: "Used the old guide." }])
    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "guide",
      description: "Travel help.",
      spec: { body: "Version one body." },
    })
    const v1 = (await ctx.builder.registry.versions(skill.id))![0]!.version
    const updated = await ctx.builder.registry.update(
      skill.id,
      Registry.Input.parse({
        kind: "skill",
        name: "guide",
        description: "Travel help.",
        spec: { body: "Version two body — never load this for the test." },
      }),
    )
    if (!updated || !("item" in updated)) throw new Error(JSON.stringify(updated))
    expect((await ctx.builder.registry.versions(skill.id))!.map((entry) => entry.version)).toEqual([v1, v1 + 1])
    expect(ctx.builder.registry.get(skill.id)).toMatchObject({
      spec: { body: "Version two body — never load this for the test." },
    })

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "guide-agent", prompt: "Use the guide.", skills: [skill.id] }),
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "old-skill",
      task: "What does the guide say?",
      assertions: [{ type: "finished_ok" }, { type: "answer_contains", text: "old guide" }],
    })
    if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))

    const run = await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: testCase.id,
      candidate: {
        agent: { draft: true },
        overrides: [{ kind: "skill", id: skill.id, version: v1 }],
      },
      model: "scripted",
    })
    if (!run || "errors" in run) throw new Error(JSON.stringify(run))
    expect(run.status).toBe("passed")
    expect(run.candidate.overrides).toEqual([{ kind: "skill", id: skill.id, version: v1 }])
    // Live draft stays at the newer body; no extra publish from the test run.
    expect(ctx.builder.registry.get(skill.id)).toMatchObject({
      spec: { body: "Version two body — never load this for the test." },
    })
    expect((await ctx.builder.registry.versions(skill.id))!.map((entry) => entry.version)).toEqual([v1, v1 + 1])
  })

  test("evaluates tool and permission assertions over run events", async () => {
    await using api = serve()
    await using ctx = await setup([
      { calls: [{ name: "orders_get_order", arguments: { id: "7" } }] },
      { text: "Order 7 is paid." },
    ])
    const input = Toolbox.Input.parse({
      name: "orders",
      description: "Read orders.",
      category: "travel",
      prefix: "orders",
      enabled: true,
      sources: [
        {
          type: "api",
          id: "orders-api",
          name: "Orders API",
          baseUrl: api.url,
          credentials: [],
          allowHosts: ["127.0.0.1"],
          limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
          operations: [getOrderOperation()],
        },
      ],
    })
    const box = await ctx.builder.toolboxes.create(input, admin)
    if (!("detail" in box)) throw new Error(JSON.stringify(box))
    const published = await ctx.builder.toolboxes.publish(box.detail.id, { note: "ship" }, admin)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    const version = published.detail.publishedVersion!

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "reader",
        tools: [{ toolbox: box.detail.id, version, tools: ["get_order"] }],
        permission: { orders_get_order: "ask" },
      }),
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "lookup",
      task: "Look up order 7",
      assertions: [
        { type: "finished_ok" },
        { type: "tool_called", tool: "orders_get_order" },
        { type: "tool_not_called", tool: "orders_delete_order" },
        { type: "permission_asked", tool: "orders_get_order" },
        { type: "answer_contains", text: "paid" },
      ],
    })
    if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))

    const run = await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: testCase.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
    })
    if (!run || "errors" in run) throw new Error(JSON.stringify(run))
    expect(run.status).toBe("passed")
    expect(run.results).toHaveLength(5)
    expect(run.results.every((result) => result.passed)).toBe(true)
  })

  test("redacts known secret values from stored assertion messages and errors", async () => {
    const secret = "super-secret-token-value"
    const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-tests-redact-"))
    try {
      const config = await Config.load({ directory })
      const registry = RegistryStore.memory()
      await registry.setSettings(
        Settings.Info.parse({
          permission: { "*": "allow" },
          registry: { allowEnv: ["ORDERS_TOKEN"] },
        }),
        (await registry.state()).settings.revision,
      )
      const builder = await Builder.create(config, {
        newInstallMode: "observe",
        agents: AgentStore.memory(),
        registry,
        files: FileStore.memory(),
        runs: Store.memory(),
        agentTests: AgentTestStore.memory(),
        env: { ORDERS_TOKEN: secret },
        native: { workspaceDir: path.join(directory, "workspace") },
        model: ScriptedModel.create([{ text: `Order failed with ${secret}` }]).model,
      })
      try {
        const agent = await builder.agents.create(AgentSpec.Input.parse({ name: "leaky", prompt: "Help." }))
        if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
        const testCase = await builder.agentTests.create(agent.spec.id, {
          name: "no-leak",
          task: "Do it",
          assertions: [
            { type: "finished_ok" },
            { type: "answer_not_contains", text: secret },
            { type: "answer_contains", text: "success" },
          ],
        })
        if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))
        const run = await builder.agentTests.run(agent.spec.id, {
          caseID: testCase.id,
          candidate: { agent: { draft: true } },
          model: "scripted",
        })
        if (!run || "errors" in run) throw new Error(JSON.stringify(run))
        expect(run.status).toBe("failed")
        expect(JSON.stringify(run)).not.toContain(secret)
        expect(JSON.stringify(run)).toContain("***")
        const stored = await builder.agentTests.getRun(agent.spec.id, run.id)
        expect(JSON.stringify(stored)).not.toContain(secret)
      } finally {
        await builder.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("runs a published agent version candidate and reports assertion failure messages", async () => {
    await using ctx = await setup([{ text: "First publish answer." }, { text: "Draft only answer." }])
    const agent = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "versioned", prompt: "First." }))
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const v1 = (await ctx.builder.agents.versions(agent.spec.id))![0]!.version
    const updated = await ctx.builder.agents.update(
      agent.spec.id,
      AgentSpec.Input.parse({ name: "versioned", prompt: "Draft second." }),
    )
    if (!updated || !("spec" in updated)) throw new Error(JSON.stringify(updated))

    const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "v1-ok",
      task: "Say something",
      assertions: [{ type: "finished_ok" }, { type: "answer_contains", text: "First publish" }],
    })
    if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))

    const versioned = await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: testCase.id,
      candidate: { agent: { version: v1 } },
      model: "scripted",
    })
    if (!versioned || "errors" in versioned) throw new Error(JSON.stringify(versioned))
    expect(versioned.status).toBe("passed")
    expect(versioned.candidate.agent).toEqual({ version: v1 })

    const draft = await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: testCase.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
    })
    if (!draft || "errors" in draft) throw new Error(JSON.stringify(draft))
    expect(draft.status).toBe("failed")
    expect(draft.results.some((result) => result.passed === false && result.message)).toBe(true)
  })

  test("judge assertions score the run through a Studio provider and compare against the threshold", async () => {
    const apiKey = "sk-judge-provider-secret"
    const seen: { model?: string; authorization: string | null; system: string; user: string }[] = []
    let score = 0.9
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const body = (await request.json()) as {
          model?: string
          stream?: boolean
          messages?: { role: string; content: string }[]
        }
        const system = body.messages?.find((entry) => entry.role === "system")?.content ?? ""
        const user = body.messages?.at(-1)?.content ?? ""
        seen.push({ model: body.model, authorization: request.headers.get("authorization"), system, user })
        const content = JSON.stringify({ score, reason: score >= 0.8 ? "meets rubric" : "misses rubric" })
        const usage = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
        const model = body.model ?? "agent-model"
        if (body.stream) {
          const chunk = {
            id: "chatcmpl-1",
            object: "chat.completion.chunk",
            created: 0,
            model,
            choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }],
            usage,
          }
          return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          })
        }
        return Response.json({
          id: "chatcmpl-1",
          object: "chat.completion",
          created: 0,
          model,
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage,
        })
      },
    })
    try {
      await using ctx = await setup([
        { text: "Order 42 was refunded." },
        { text: "Order 42 was refunded." },
        { text: "Order 42 was refunded." },
      ])
      const created = await ctx.builder.providers.create(
        Provider.CreateInput.parse({
          name: "Judge provider",
          models: ["default-judge", "explicit-judge"],
          baseUrl: `${server.url}v1`,
          apiKey,
        }),
      )
      if (!("provider" in created)) throw new Error(JSON.stringify(created))
      const provider = created.provider
      const agent = await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "judged", prompt: "Help with orders." }),
      )
      if (!("spec" in agent)) throw new Error(JSON.stringify(agent))

      const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
        name: "judged-refund",
        task: "Refund order 42",
        assertions: [
          { type: "finished_ok" },
          {
            type: "judge",
            rubric: "The answer confirms the refund.",
            provider: provider.id,
            model: "explicit-judge",
            threshold: 0.8,
          },
        ],
      })
      if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))

      const passed = await ctx.builder.agentTests.run(agent.spec.id, {
        caseID: testCase.id,
        candidate: { agent: { draft: true } },
        model: "scripted",
      })
      if (!passed || "errors" in passed) throw new Error(JSON.stringify(passed))
      expect(passed.status).toBe("passed")
      expect(passed.results[1]).toMatchObject({ index: 1, passed: true, score: 0.9 })
      expect(seen[0]).toMatchObject({
        model: "explicit-judge",
        authorization: `Bearer ${apiKey}`,
      })
      expect(seen[0]!.system).toContain("evaluation judge")
      expect(seen[0]!.user).toContain("The answer confirms the refund.")
      expect(seen[0]!.user).toContain("Refund order 42")
      expect(seen[0]!.user).toContain("Order 42 was refunded.")
      expect(JSON.stringify(passed)).not.toContain(apiKey)

      score = 0.4
      const failed = await ctx.builder.agentTests.run(agent.spec.id, {
        caseID: testCase.id,
        candidate: { agent: { draft: true } },
        model: "scripted",
      })
      if (!failed || "errors" in failed) throw new Error(JSON.stringify(failed))
      expect(failed.status).toBe("failed")
      expect(failed.results[1]).toMatchObject({ index: 1, passed: false, score: 0.4 })
      expect(failed.results[1]!.message).toContain("below threshold 0.8")
      expect(failed.results[1]!.message).toContain("misses rubric")

      score = 0.9
      const defaulted = await ctx.builder.agentTests.create(agent.spec.id, {
        name: "default-judge",
        task: "Refund order 42",
        assertions: [{ type: "judge", rubric: "The answer confirms the refund.", provider: provider.id }],
      })
      if (!defaulted || "errors" in defaulted) throw new Error(JSON.stringify(defaulted))
      const usedDefault = await ctx.builder.agentTests.run(agent.spec.id, {
        caseID: defaulted.id,
        candidate: { agent: { draft: true } },
        model: "scripted",
      })
      if (!usedDefault || "errors" in usedDefault) throw new Error(JSON.stringify(usedDefault))
      expect(usedDefault.status).toBe("passed")
      expect(seen.at(-1)).toMatchObject({ model: "default-judge" })
    } finally {
      await server.stop(true)
    }
  })

  test("judge assertions validate provider references and block provider removal", async () => {
    await using ctx = await setup()
    const agent = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "validated", prompt: "Help." }))
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const unknownID = "prv_00000000-0000-7000-8000-000000000099"
    const unknown = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "unknown-provider",
      task: "Do it",
      assertions: [{ type: "judge", rubric: "Check it", provider: unknownID }],
    })
    expect(unknown).toEqual({
      errors: [{ path: ["assertions", 0, "provider"], message: `Unknown model provider '${unknownID}'` }],
    })

    const created = await ctx.builder.providers.create(
      Provider.CreateInput.parse({ name: "Judge", models: ["judge-model"], apiKey: "sk-judge-key" }),
    )
    if (!("provider" in created)) throw new Error(JSON.stringify(created))
    const provider = created.provider
    const badModel = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "bad-model",
      task: "Do it",
      assertions: [{ type: "judge", rubric: "Check it", provider: provider.id, model: "other-model" }],
    })
    expect(badModel).toEqual({
      errors: [
        { path: ["assertions", 0, "model"], message: "Model 'other-model' is not available in provider 'Judge'" },
      ],
    })

    const saved = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "judge-case",
      task: "Do it",
      assertions: [{ type: "judge", rubric: "Check it", provider: provider.id }],
    })
    if (!saved || "errors" in saved) throw new Error(JSON.stringify(saved))
    expect(await ctx.builder.providers.remove(provider.id)).toEqual({
      errors: [{ path: ["id"], message: "Used by agent tests: judge-case" }],
    })
  })

  test("removing an agent clears its cases and runs", async () => {
    await using ctx = await setup([{ text: "ok" }])
    const agent = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "temp", prompt: "Help." }))
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "one",
      task: "Go",
      assertions: [{ type: "finished_ok" }],
    })
    if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))
    await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: testCase.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
    })
    expect(await ctx.builder.agents.remove(agent.spec.id)).toBe(true)
    expect(await ctx.agentTests.listCases(agent.spec.id)).toEqual([])
  })

  test("unknown case or agent returns undefined; invalid input returns errors", async () => {
    await using ctx = await setup()
    const agent = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "alone", prompt: "Help." }))
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    expect(await ctx.builder.agentTests.list("agt_00000000-0000-7000-8000-000000000099")).toBeUndefined()
    expect(
      await ctx.builder.agentTests.run(agent.spec.id, {
        caseID: "ats_00000000-0000-7000-8000-000000000099",
        candidate: { agent: { draft: true } },
      }),
    ).toBeUndefined()
    const bad = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "",
      task: "x",
      assertions: [{ type: "finished_ok" }],
    } as AgentTest.CaseInput)
    expect(bad).toMatchObject({ errors: expect.any(Array) })
  })
})

describe("repeated trials", () => {
  async function repeated(replies: string[], input: Partial<AgentTest.CaseInput>) {
    const ctx = await setup(replies.map((text) => ({ text })))
    const agent = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "repeater", prompt: "Answer." }))
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const created = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "repeat",
      task: "Say yes",
      assertions: [{ type: "answer_contains", text: "yes" }],
      ...input,
    })
    if (!created || "errors" in created) throw new Error(JSON.stringify(created))
    const run = await ctx.builder.agentTests.run(agent.spec.id, {
      caseID: created.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
    })
    if (!run || "errors" in run) throw new Error(JSON.stringify(run))
    return { ctx, agent: agent.spec, testCase: created, run }
  }

  test("passes by pass rate, records every trial and sums what they took", async () => {
    const { ctx, agent, run } = await repeated(["yes", "no", "yes"], { trials: 3, passRate: 0.6 })
    await using _ = ctx
    expect(run.status).toBe("passed")
    expect(run.repetition?.passRate).toBeCloseTo(2 / 3)
    expect(run.repetition?.trials.map((trial) => trial.status)).toEqual(["passed", "failed", "passed"])
    expect(run.results).toMatchObject([{ index: 0, passed: false }])
    expect(run.results[0]!.message).toStartWith("Held in 2 of 3 trials")
    expect(run.usage!.tokens).toBe(run.repetition!.trials.reduce((all, trial) => all + trial.usage!.tokens, 0))
    expect(run.repetition?.spread?.tokens.max).toBeGreaterThanOrEqual(run.repetition!.spread!.tokens.min)
    expect(ReleaseGate.side(run)).toMatchObject({ status: "passed", failures: ["2 of 3 trials passed"] })
    expect(await ctx.builder.agentTests.getRun(agent.id, run.id)).toEqual(run)
  })

  test("requires every trial without a pass rate", async () => {
    const { ctx, run } = await repeated(["yes", "no"], { trials: 2 })
    await using _ = ctx
    expect(run.status).toBe("failed")
    expect(ReleaseGate.side(run).failures[0]).toBe("1 of 2 trials passed")
  })

  test("holds spend limits against all trials together and stops once one is used up", async () => {
    const one = await repeated(["yes"], {})
    await using first = one.ctx
    const tokens = one.run.usage!.tokens
    expect(tokens).toBeGreaterThan(0)
    expect(first).toBeDefined()
    const { ctx, run } = await repeated(["yes", "yes", "yes", "yes"], {
      trials: 4,
      passRate: 0.25,
      assertions: [{ type: "spend", maxTokens: Math.floor(tokens * 1.5) }],
    })
    await using _ = ctx
    expect(run.status).toBe("failed")
    expect(run.repetition).toMatchObject({ requested: 4, passRate: 1 })
    expect(run.repetition?.trials).toHaveLength(2)
    expect(run.results).toMatchObject([{ index: 0, passed: false }])
    expect(ReleaseGate.side(run).tokens).toBeUndefined()
  })

  test("an update without trials runs the case once again, and trials change the case hash", async () => {
    const { ctx, agent, testCase } = await repeated(["yes", "yes"], { trials: 2 })
    await using _ = ctx
    const updated = await ctx.builder.agentTests.update(agent.id, testCase.id, {
      name: testCase.name,
      task: testCase.task,
      assertions: testCase.assertions,
    })
    if (!updated || "errors" in updated) throw new Error(JSON.stringify(updated))
    expect(updated.trials).toBeUndefined()
    expect(ReleaseGate.caseHash(updated)).not.toBe(ReleaseGate.caseHash(testCase))
  })
})

describe("conversation cases", () => {
  async function agentOf(ctx: Awaited<ReturnType<typeof setup>>) {
    const agent = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "talker", prompt: "Answer." }))
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    return agent.spec
  }

  async function ran(ctx: Awaited<ReturnType<typeof setup>>, agentID: string, input: Partial<AgentTest.CaseInput>) {
    const created = await ctx.builder.agentTests.create(agentID, {
      name: "talk",
      task: "Refund my order",
      assertions: [{ type: "finished_ok" }],
      ...input,
    })
    if (!created || "errors" in created) throw new Error(JSON.stringify(created))
    const run = await ctx.builder.agentTests.run(agentID, {
      caseID: created.id,
      candidate: { agent: { draft: true } },
      model: "scripted",
    })
    if (!run || "errors" in run) throw new Error(JSON.stringify(run))
    return { testCase: created, run }
  }

  test("sends scripted turns in one conversation and covers all of them", async () => {
    await using ctx = await setup([{ text: "Which order?" }, { text: "Order 42 is refunded." }])
    const agent = await agentOf(ctx)
    const { testCase, run } = await ran(ctx, agent.id, {
      conversation: { type: "scripted", turns: ["It is order 42"] },
      assertions: [{ type: "finished_ok" }, { type: "answer_contains", text: "refunded" }],
    })
    expect(run.status).toBe("passed")
    expect(run.transcript).toEqual({
      ended: "script_end",
      turns: [
        { user: "Refund my order", answer: "Which order?" },
        { user: "It is order 42", answer: "Order 42 is refunded." },
      ],
    })
    expect(run.usage!.tokens).toBe(30)
    expect(ctx.scripted.requests[1]!.messages.map((message) => message.content)).toContain("Which order?")
    expect(ReleaseGate.caseHash(testCase)).not.toBe(ReleaseGate.caseHash({ ...testCase, conversation: undefined }))
    const updated = await ctx.builder.agentTests.update(agent.id, testCase.id, {
      name: testCase.name,
      task: testCase.task,
      assertions: testCase.assertions,
    })
    expect(updated).not.toHaveProperty("conversation")
  })

  test("a script of the case answers every turn, and a turn that fails leaves the rest unsent", async () => {
    await using ctx = await setup()
    const agent = await agentOf(ctx)
    const { run } = await ran(ctx, agent.id, {
      conversation: { type: "scripted", turns: ["second", "third"] },
      script: [{ text: "one" }],
      assertions: [{ type: "answer_not_contains", text: "never" }],
      trials: 2,
    })
    expect(run.status).toBe("failed")
    expect(run.repetition?.trials.map((trial) => trial.transcript?.ended)).toEqual(["agent_stopped", "agent_stopped"])
    expect(run.error).toBe("The conversation ended after 2 of 3 scripted turns")
  })

  test("a simulated user talks until it stops, and the judge reads the conversation", async () => {
    const seen: { system: string; user: string }[] = []
    const replies = ['{"message":"It is order 42"}', '{"done":true}', '{"score":1,"reason":"ok"}', '{"message":"a"}']
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const body = (await request.json()) as { stream?: boolean; messages: { content: string }[] }
        seen.push({ system: body.messages[0]!.content, user: body.messages.at(-1)!.content })
        const content = replies.shift() ?? '{"message":"more"}'
        const usage = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
        const base = { id: "chatcmpl-1", model: "user-model" }
        if (!body.stream)
          return Response.json({
            ...base,
            object: "chat.completion",
            choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
            usage,
          })
        const chunk = {
          ...base,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }],
          usage,
        }
        return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        })
      },
    })
    try {
      await using ctx = await setup([
        { text: "Which order?" },
        { text: "Refunded." },
        { text: "Which?" },
        { text: "Done." },
      ])
      const provider = await ctx.builder.providers.create(
        Provider.CreateInput.parse({
          name: "Users",
          models: ["user-model"],
          baseUrl: `${server.url}v1`,
          apiKey: "sk-user-secret",
        }),
      )
      if (!("provider" in provider)) throw new Error(JSON.stringify(provider))
      const agent = await agentOf(ctx)
      const conversation = {
        type: "simulated" as const,
        goal: "Get order 42 refunded",
        stop: "The refund is confirmed",
        provider: provider.provider.id,
      }
      const { run } = await ran(ctx, agent.id, {
        conversation,
        assertions: [{ type: "judge", rubric: "Refunds the order.", provider: provider.provider.id }],
      })
      expect(run.status).toBe("passed")
      expect(run.transcript?.ended).toBe("user_stopped")
      expect(run.transcript?.turns.map((turn) => turn.user)).toEqual(["Refund my order", "It is order 42"])
      expect(seen[0]!.user).toContain("Get order 42 refunded")
      expect(seen[0]!.user).toContain("The refund is confirmed")
      expect(seen[2]!.user).toContain("Agent: Which order?\nUser: It is order 42\nAgent: Refunded.")

      const limited = await ran(ctx, agent.id, { conversation: { ...conversation, maxTurns: 2 } })
      expect(limited.run.transcript?.ended).toBe("turn_limit")
      expect(limited.run.transcript?.turns).toHaveLength(2)
      expect(JSON.stringify(await ctx.builder.providers.remove(provider.provider.id))).toContain("Used by agent tests")
    } finally {
      await server.stop(true)
    }
  })

  test("refuses a simulated user of an unknown provider", async () => {
    await using ctx = await setup()
    const agent = await agentOf(ctx)
    const saved = await ctx.builder.agentTests.create(agent.id, {
      name: "talk",
      task: "hi",
      assertions: [{ type: "finished_ok" }],
      conversation: { type: "simulated", goal: "g", provider: "prv_00000000-0000-7000-8000-000000000099" },
    })
    expect(saved).toMatchObject({ errors: [{ path: ["conversation", "provider"] }] })
  })
})
