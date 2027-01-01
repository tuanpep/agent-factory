import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Artifact } from "../src/artifact"
import { Id } from "../src/id"
import { Run } from "../src/run"
import { Settings } from "../src/settings"

describe("Id", () => {
  test("agent makes IDs the schema accepts", () => {
    expect(Id.Agent.safeParse(Id.agent()).success).toBe(true)
  })

  test("create makes IDs of each registry kind", () => {
    expect(Id.Policy.safeParse(Id.create("policy")).success).toBe(true)
    expect(Id.Skill.safeParse(Id.create("skill")).success).toBe(true)
    expect(Id.McpServer.safeParse(Id.create("mcp")).success).toBe(true)
    expect(Id.Prompt.safeParse(Id.create("prompt")).success).toBe(true)
    expect(Id.Policy.safeParse(Id.create("skill")).success).toBe(false)
  })

  test("rejects a body that is not a UUID", () => {
    expect(Id.Agent.safeParse("agt_m4x2k9c0001a3f").success).toBe(false)
  })

  test("rejects a malformed UUID and other UUID versions", () => {
    expect(Id.Agent.safeParse("agt_019b1f6e-5c00-7000-8a3f").success).toBe(false)
    expect(Id.Agent.safeParse("agt_019b1f6e-5c00-4000-8a3f-2b6c1d9e4f70").success).toBe(false)
  })

  test("rejects another prefix, a missing body and upper case", () => {
    expect(Id.Agent.safeParse("prv_abc").success).toBe(false)
    expect(Id.Agent.safeParse("agt_").success).toBe(false)
    expect(Id.Agent.safeParse("agt_ABC").success).toBe(false)
    expect(Id.Agent.safeParse("agent").success).toBe(false)
  })
})

describe("AgentSpec.Info", () => {
  const minimal = { id: "agt_00000000-0000-7000-8000-000000000001", name: "researcher" }

  test("rejects filename templates whose shortest expansion exceeds 255 UTF-8 bytes", () => {
    const parse = (filenameTemplate: string) =>
      AgentSpec.Info.safeParse({ ...minimal, io: { output: { filenameTemplate } } })
    const tokens = "{runId}{index}{name}{name}"
    expect(parse(`${"a".repeat(210)}${tokens}`).success).toBe(true)
    expect(parse(`${"é".repeat(105)}${tokens}`).success).toBe(true)
    for (const literal of ["a".repeat(211), `${"é".repeat(105)}a`]) {
      const result = parse(`${literal}${tokens}`)
      expect(result.error?.issues).toContainEqual(
        expect.objectContaining({
          path: ["io", "output", "filenameTemplate"],
          message: expect.stringContaining("255 UTF-8 bytes"),
        }),
      )
    }
  })

  test("applies defaults", () => {
    expect(AgentSpec.Info.parse(minimal)).toEqual({
      ...minimal,
      description: "",
      category: "common",
      prompts: [],
      prompt: "",
      tools: [],
      skills: [],
      subagents: [],
      policies: [],
      guardrails: [],
      permission: {},
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        extraction: {
          enabled: false,
          topics: [],
          consolidate: true,
          procedural: "personal",
          proceduralThreshold: 2,
        },
      },
      limits: {},
      mode: "primary",
      fallbacks: [],
      scoring: { scorers: [] },
    })
  })

  test("parses scoring scorers and rejects duplicate ids and out-of-range sampling rates", () => {
    const spec = AgentSpec.Info.parse({
      ...minimal,
      scoring: {
        scorers: [
          {
            id: "has-word",
            check: { type: "answer_contains", text: "refunded" },
            sample: { rate: 1 },
          },
          {
            id: "judge",
            check: { type: "judge", rubric: "Is the answer helpful?", model: "fast-model" },
            sample: { rate: 0.25, origins: ["api"] },
          },
          { id: "valid", check: { type: "output_valid" }, sample: { rate: 0.5 } },
        ],
      },
    })
    expect(spec.scoring.scorers.map((scorer) => scorer.check.type)).toEqual([
      "answer_contains",
      "judge",
      "output_valid",
    ])
    expect(
      AgentSpec.Info.safeParse({
        ...minimal,
        scoring: {
          scorers: [
            { id: "same", check: { type: "finished_ok" }, sample: { rate: 1 } },
            { id: "same", check: { type: "output_valid" }, sample: { rate: 0.5 } },
          ],
        },
      }).success,
    ).toBe(false)
    expect(
      AgentSpec.Info.safeParse({
        ...minimal,
        scoring: { scorers: [{ id: "bad", check: { type: "output_valid" }, sample: { rate: 1.5 } }] },
      }).success,
    ).toBe(false)
  })

  test("parses memory scope, readOnly and shared access, and rejects unknown values", () => {
    expect(AgentSpec.Info.parse({ ...minimal, memory: { scope: "none" } }).memory).toEqual({
      scope: "none",
      shared: { access: "none" },
    })
    expect(AgentSpec.Info.parse({ ...minimal, memory: { scope: "user", readOnly: true } }).memory).toEqual({
      scope: "user",
      readOnly: true,
      shared: { access: "none" },
    })
    expect(AgentSpec.Info.parse({ ...minimal, memory: { shared: { access: "read_write" } } }).memory).toEqual({
      scope: "user_agent",
      shared: { access: "read_write" },
    })
    expect(AgentSpec.Info.parse(minimal).memory.extraction).toEqual({
      enabled: false,
      topics: [],
      consolidate: true,
      procedural: "personal",
      proceduralThreshold: 2,
    })
    expect(AgentSpec.Info.safeParse({ ...minimal, memory: { scope: "world" } }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, memory: { shared: { access: "write" } } }).success).toBe(false)
  })

  test("parses extraction topics with defaults and refuses invalid topics", () => {
    const memory = AgentSpec.Info.parse({
      ...minimal,
      memory: {
        extraction: {
          enabled: true,
          topics: [
            {
              label: "budget",
              instructions: "Amounts the user mentions",
              kind: "fact",
              examples: ["Budget is 1,000 USD"],
            },
          ],
        },
      },
    }).memory
    expect(memory.extraction).toEqual({
      enabled: true,
      consolidate: true,
      procedural: "personal",
      proceduralThreshold: 2,
      topics: [
        { label: "budget", instructions: "Amounts the user mentions", kind: "fact", examples: ["Budget is 1,000 USD"] },
      ],
    })
    expect(AgentSpec.Info.parse({ ...minimal, memory: { extraction: { enabled: true } } }).memory.extraction).toEqual({
      enabled: true,
      topics: [],
      consolidate: true,
      procedural: "personal",
      proceduralThreshold: 2,
    })
    expect(
      AgentSpec.Info.safeParse({ ...minimal, memory: { extraction: { topics: [{ label: "", instructions: "x" }] } } })
        .success,
    ).toBe(false)
    expect(
      AgentSpec.Info.safeParse({
        ...minimal,
        memory: { extraction: { topics: [{ label: "x", instructions: "y", kind: "rumor" }] } },
      }).success,
    ).toBe(false)
  })

  test("settings memory holds optional extraction and maintenance fields", () => {
    const embedding = { provider: "prv_0195e9a8-7c1e-7000-8000-000000000000", model: "text-embedding-3-small" }
    const parsed = Settings.Info.parse({
      memory: {
        extractionModel: "gpt-4.1-mini",
        embedding,
        retentionDays: 30,
        maxEntriesPerNamespace: 200,
      },
    })
    expect(parsed.memory).toEqual({
      extractionModel: "gpt-4.1-mini",
      embedding,
      retentionDays: 30,
      maxEntriesPerNamespace: 200,
      preferenceKeys: [],
    })
    expect(Settings.Info.parse({}).memory).toEqual({ preferenceKeys: [] })
    // A bare model name names no provider.
    expect(Settings.Info.parse({ memory: { embedding: "text-embedding-3-small" } }).memory.embedding).toBeUndefined()
    expect(Settings.Info.safeParse({ memory: { retentionDays: 0 } }).success).toBe(false)
    expect(Settings.Info.safeParse({ memory: { maxEntriesPerNamespace: -1 } }).success).toBe(false)
  })

  test("parses a full spec", () => {
    const spec = AgentSpec.Info.parse({
      ...minimal,
      tools: [{ toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 2, tools: ["read_file"] }],
      subagents: ["agt_00000000-0000-7000-8000-000000000002"],
      permission: { write_file: "ask" },
      limits: { maxSteps: 5, budget: { maxTokens: 50000 } },
      mode: "all",
    })
    expect(spec.tools).toHaveLength(1)
  })

  test("references registry items by ID", () => {
    const spec = AgentSpec.Info.parse({
      ...minimal,
      category: "travel",
      prompts: ["prm_00000000-0000-7000-8000-000000000001"],
      tools: [
        { toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 1 },
        { mcp: "mcp_00000000-0000-7000-8000-000000000001", tools: ["search_flights"] },
      ],
      skills: ["skl_00000000-0000-7000-8000-000000000001"],
      policies: ["pol_00000000-0000-7000-8000-000000000001", "pol_00000000-0000-7000-8000-000000000002"],
    })
    expect(spec.tools).toEqual([
      { toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 1 },
      { mcp: "mcp_00000000-0000-7000-8000-000000000001", tools: ["search_flights"] },
    ])
  })

  test("accepts label and exact version refs for prompts, skills and policies", () => {
    const prompt = "prm_00000000-0000-7000-8000-000000000001"
    const skill = "skl_00000000-0000-7000-8000-000000000001"
    const policy = "pol_00000000-0000-7000-8000-000000000001"
    const spec = AgentSpec.Info.parse({
      ...minimal,
      prompts: [prompt, { prompt, label: "staging" }, { prompt, version: 2 }],
      skills: [skill, { skill, label: "production" }, { skill, version: 3 }],
      policies: [policy, { policy, label: "production" }, { policy, version: 4 }],
    })
    expect(spec.prompts).toEqual([prompt, { prompt, label: "staging" }, { prompt, version: 2 }])
    expect(spec.skills).toEqual([skill, { skill, label: "production" }, { skill, version: 3 }])
    expect(spec.policies).toEqual([policy, { policy, label: "production" }, { policy, version: 4 }])
    expect(AgentSpec.PartRef.safeParse({ policy, version: 1 }).success).toBe(true)
    expect(AgentSpec.PartRef.safeParse({ prompt, label: "staging" }).success).toBe(true)

    expect(AgentSpec.Info.safeParse({ ...minimal, prompts: [{ prompt, version: 0 }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, prompts: [{ prompt, label: "latest" }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, prompts: [{ prompt, label: "a", version: 1 }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, skills: [{ prompt, label: "production" }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, policies: [{ policy, label: "Bad" }] }).success).toBe(false)
  })

  test("rejects registry references by name or of the wrong kind", () => {
    expect(AgentSpec.Info.safeParse({ ...minimal, skills: ["travel-policy"] }).success).toBe(false)
    expect(
      AgentSpec.Info.safeParse({ ...minimal, policies: ["skl_00000000-0000-7000-8000-000000000001"] }).success,
    ).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, tools: [{ mcp: "flights" }] }).success).toBe(false)
    expect(
      AgentSpec.Info.safeParse({
        ...minimal,
        tools: [{ mcp: "mcp_00000000-0000-7000-8000-000000000001", options: {} }],
      }).success,
    ).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, category: "Travel Team" }).success).toBe(false)
  })

  test("toolbox refs accept an integer build or a version range and reject invalid versions", () => {
    const toolbox = "tbx_00000000-0000-7000-8000-000000000001"
    for (const version of [2, "1.4.2", "~1.4", "^1.4", "beta"]) {
      expect(AgentSpec.ToolboxRef.parse({ toolbox, version }).version).toBe(version)
    }
    for (const version of [0, -1, 1.5, "1.4", "~1.4.0", ">=1.0.0", "Beta", ""]) {
      expect(AgentSpec.ToolboxRef.safeParse({ toolbox, version }).success).toBe(false)
    }
  })

  test("rejects names as references, pack refs, mixed tool refs and bad limits", () => {
    expect(AgentSpec.Info.safeParse({ ...minimal, subagents: ["helper"] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, tools: [{ pack: "files" }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, tools: [{ pack: "files", http: "htl_1" }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, name: "bad/name" }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, mode: "admin" }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, limits: { maxSteps: 0 } }).success).toBe(false)
  })

  test("accepts and normalizes Vietnamese names while rejecting unsafe filename characters", () => {
    expect(AgentSpec.Input.parse({ name: `  ${"Hội nhập".normalize("NFD")}  ` }).name).toBe("Hội nhập")
    for (const name of ["", " ", "bad\nname", 'bad"name', "bad\\name", "-agent"])
      expect(AgentSpec.Input.safeParse({ name }).success).toBe(false)
  })

  test("stored specs still parse an MCP ref, but the input refuses it with a clear message", () => {
    const mcpRef = { mcp: "mcp_00000000-0000-7000-8000-000000000001", tools: ["search_flights"] }
    expect(AgentSpec.Info.parse({ ...minimal, tools: [mcpRef] }).tools).toEqual([mcpRef])
    const refused = AgentSpec.Input.safeParse({ name: "researcher", tools: [mcpRef] })
    expect(refused.success).toBe(false)
    expect(!refused.success && refused.error.issues).toEqual([
      expect.objectContaining({
        path: ["tools", 0],
        message: "MCP refs are read-only; add an MCP source to a toolbox and select the toolbox instead",
      }),
    ])
    expect(
      AgentSpec.Input.safeParse({
        name: "researcher",
        tools: [{ toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 1 }],
      }).success,
    ).toBe(true)
  })

  test("the input has no ID and accepts an optional changelog that is not stored", () => {
    expect(AgentSpec.Input.safeParse({ name: "a" }).success).toBe(true)
    expect(AgentSpec.Input.parse({ name: "a", changelog: "  New tools  " }).changelog).toBe("New tools")
    expect(AgentSpec.Input.safeParse({ name: "a", changelog: "x".repeat(501) }).success).toBe(false)
    expect(AgentSpec.Info.parse({ ...minimal, changelog: "New tools" })).not.toHaveProperty("changelog")
  })

  test("drops fields it does not know, such as those of older specs", () => {
    expect(AgentSpec.Info.parse({ ...minimal, legacy: null, hooks: [] })).not.toHaveProperty("hooks")
  })

  test("new saves refuse fields over bounds while stored specs still load and warn", () => {
    const { Bounds } = AgentSpec
    const input = (overrides: object) => AgentSpec.Input.safeParse({ name: "researcher", ...overrides })
    expect(input({ name: "a".repeat(Bounds.name) }).success).toBe(true)
    expect(input({ name: "a".repeat(Bounds.name + 1) }).success).toBe(false)
    expect(input({ description: "x".repeat(Bounds.description + 1) }).success).toBe(false)
    expect(input({ prompt: "x".repeat(Bounds.prompt + 1) }).success).toBe(false)
    expect(
      input({
        prompts: Array.from({ length: Bounds.references + 1 }, () => "prm_00000000-0000-7000-8000-000000000001"),
      }).success,
    ).toBe(false)
    expect(
      input({
        tools: Array.from({ length: Bounds.tools + 1 }, () => ({
          toolbox: "tbx_00000000-0000-7000-8000-000000000001",
          version: 1,
        })),
      }).success,
    ).toBe(false)
    expect(
      input({
        tools: [
          {
            toolbox: "tbx_00000000-0000-7000-8000-000000000001",
            version: 1,
            tools: Array.from({ length: Bounds.toolNames + 1 }, () => "op"),
          },
        ],
      }).success,
    ).toBe(false)
    expect(
      input({
        tools: [
          {
            toolbox: "tbx_00000000-0000-7000-8000-000000000001",
            version: 1,
            tools: ["x".repeat(Bounds.toolName + 1)],
          },
        ],
      }).success,
    ).toBe(false)

    const oversized = {
      prompt: "x".repeat(Bounds.prompt + 1),
      tools: [
        {
          toolbox: "tbx_00000000-0000-7000-8000-000000000001",
          version: 1,
          tools: Array.from({ length: Bounds.toolNames + 1 }, () => "op"),
        },
      ],
    }
    const stored = AgentSpec.Info.parse({ ...minimal, ...oversized })
    expect(stored.prompt).toHaveLength(Bounds.prompt + 1)
    expect(AgentSpec.boundViolations(stored)).toEqual([
      { path: ["prompt"], message: `Use a prompt of at most ${Bounds.prompt} characters` },
      { path: ["tools", 0, "tools"], message: `Use at most ${Bounds.toolNames} tool names` },
    ])
  })

  test("declares structured output schemas and expected files, rejecting unsafe names and media types", () => {
    const io = {
      output: {
        schema: { type: "object", properties: { total: { type: "number" } }, required: ["total"] },
        files: [{ name: "report.csv", mediaType: "text/csv", required: true }],
      },
    }
    expect(AgentSpec.Info.parse({ ...minimal, io }).io).toEqual(io)
    expect(
      AgentSpec.Input.safeParse({ name: "researcher", io: { output: { files: [{ name: "a/b" }] } } }).success,
    ).toBe(false)
    expect(
      AgentSpec.Input.safeParse({
        name: "researcher",
        io: { output: { files: [{ name: "a.csv", mediaType: "bad" }] } },
      }).success,
    ).toBe(false)
  })
})

describe("artifact, run and share contracts", () => {
  test("artifacts carry a positive version and links carry expiry", () => {
    const info = {
      id: "art_1",
      filename: "report.md",
      mediaType: "text/plain",
      sizeBytes: 3,
      version: 2,
      createdAt: "2026-01-01T00:00:00.000Z",
    }
    expect(Artifact.Info.parse(info).version).toBe(2)
    expect(Artifact.Info.safeParse({ ...info, version: 0 }).success).toBe(false)
    expect(Artifact.Link.parse({ url: "/api/artifacts/art_1/download?token=x", expiresAt: info.createdAt }).url).toBe(
      "/api/artifacts/art_1/download?token=x",
    )
    expect(Artifact.LinkInput.safeParse({ expiresInSeconds: 0 }).success).toBe(false)
    expect(Artifact.DownloadQuery.safeParse({}).success).toBe(false)
    expect(Api.routes.artifact.link).toMatchObject({ method: "POST", path: "/api/artifacts/:artifactID/links" })
    expect(Api.routes.artifact.download).toMatchObject({ method: "GET", path: "/api/artifacts/:artifactID/download" })
    expect(Api.routes.run.download.query).toBe(Artifact.VersionQuery)
  })

  test("run info carries an optional structured output and warnings", () => {
    const info = {
      id: "run_1",
      task: "t",
      agentID: "agt_1",
      agent: "a",
      model: "m",
      parentRunID: null,
      sessionID: null,
      status: "completed",
      createdAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "2026-01-01T00:00:01.000Z",
      answer: "ok",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2 },
    }
    expect(Run.Info.parse({ ...info, output: { total: 2 }, warnings: ["missing report.csv"] })).toMatchObject({
      output: { total: 2 },
      warnings: ["missing report.csv"],
    })
    expect(Run.Info.parse(info)).not.toHaveProperty("output")
  })
})

describe("AgentSpec versions and routes", () => {
  const agentID = "agt_00000000-0000-7000-8000-000000000001"
  const summary = {
    agentID,
    version: 2,
    hash: "sha256:def",
    changelog: "Add a skill",
    author: "usr_00000000-0000-7000-8000-000000000001",
    createdAt: "2026-12-14T00:00:00.000Z",
  }

  test("a version adds its spec snapshot to the summary fields", () => {
    expect(AgentSpec.VersionSummary.parse({ ...summary, spec: { id: agentID } })).toEqual(summary)
    expect(AgentSpec.Version.parse({ ...summary, spec: { id: agentID, name: "researcher" } })).toMatchObject({
      ...summary,
      spec: { id: agentID, name: "researcher" },
    })
    expect(
      AgentSpec.Version.safeParse({ ...summary, agentID: "skl_00000000-0000-7000-8000-000000000001", spec: {} })
        .success,
    ).toBe(false)
    expect(AgentSpec.Version.safeParse({ ...summary, version: 0, spec: { id: agentID, name: "r" } }).success).toBe(
      false,
    )
  })

  test("history, version and diff routes are wired under the agent ID", () => {
    expect(Api.routes.agent.versions).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/versions",
    })
    expect(Api.routes.agent.version).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/versions/:version",
    })
    expect(Api.routes.agent.diff).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/versions/:from/diff/:to",
    })
    expect(Api.routes.agent.versions.response.safeParse([summary]).success).toBe(true)
    expect(
      Api.routes.agent.version.response.safeParse({ ...summary, spec: { id: agentID, name: "researcher" } }).success,
    ).toBe(true)
    expect(Api.routes.agent.diff.response.safeParse({ fields: [] }).success).toBe(true)
  })
})
