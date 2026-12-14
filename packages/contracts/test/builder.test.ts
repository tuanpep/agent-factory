import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Change } from "../src/change"
import { HttpTool } from "../src/http-tool"
import { Id } from "../src/id"
import { JsonSchema } from "../src/json-schema"
import { Library } from "../src/library"
import { McpServer } from "../src/mcp-server"
import { Provider } from "../src/provider"
import { Secret } from "../src/secret"
import { Settings } from "../src/settings"
import { Setup } from "../src/setup"
import { TestCase } from "../src/test-case"

describe("Id", () => {
  test("create makes IDs the matching schema accepts", () => {
    expect(Id.Agent.safeParse(Id.create("agent")).success).toBe(true)
    expect(Id.Provider.safeParse(Id.create("provider")).success).toBe(true)
    expect(Id.Change.safeParse(Id.create("change")).success).toBe(true)
  })

  test("rejects another prefix, a missing body and upper case", () => {
    expect(Id.Agent.safeParse("prv_abc").success).toBe(false)
    expect(Id.Agent.safeParse("agt_").success).toBe(false)
    expect(Id.Agent.safeParse("agt_ABC").success).toBe(false)
    expect(Id.Agent.safeParse("agent").success).toBe(false)
  })

  test("Config accepts settings and every versioned kind", () => {
    for (const id of ["settings", "agt_1", "prv_1", "mcp_1", "htl_1", "skl_1", "inb_1"])
      expect(Id.Config.safeParse(id).success).toBe(true)
    expect(Id.Config.safeParse("chg_1").success).toBe(false)
  })
})

describe("Secret", () => {
  test("names are upper snake case", () => {
    expect(Secret.Name.safeParse("OPENAI_KEY").success).toBe(true)
    for (const bad of ["openai_key", "1KEY", "_KEY", "KEY-1", "", "KEY NAME"])
      expect(Secret.Name.safeParse(bad).success).toBe(false)
  })

  test("a ref has exactly a secret name", () => {
    expect(Secret.Ref.safeParse({ secret: "A_B" }).success).toBe(true)
    expect(Secret.Ref.safeParse({ secret: "a" }).success).toBe(false)
    expect(Secret.Ref.safeParse({ secret: "A", value: "x" }).success).toBe(false)
  })

  test("names finds each placeholder once", () => {
    expect(Secret.names("Bearer ${secret:TOKEN} ${secret:TOKEN} ${secret:OTHER_1} ${secret:bad}")).toEqual([
      "TOKEN",
      "OTHER_1",
    ])
    expect(Secret.names("no placeholders")).toEqual([])
  })

  test("the info shape holds no value", () => {
    const info = Secret.Info.parse({ name: "A", updatedAt: "t", usedBy: [{ id: "prv_1", name: "OpenAI" }], value: "x" })
    expect("value" in info).toBe(false)
  })
})

describe("Settings.Info", () => {
  test("applies the defaults of xone.json, with references unset", () => {
    const settings = Settings.Info.parse({})
    expect(settings).toMatchObject({
      model: null,
      defaultAgent: null,
      maxSteps: 10,
      maxTokens: 2048,
      toolOutputMaxChars: 16000,
      repeatLimit: 3,
      workspace: "workspace",
      permissionTimeoutSeconds: 600,
      permission: { "*": "allow", write_file: "ask" },
      compaction: { triggerTokens: 24000, keepRecent: 8 },
      retry: { attempts: 4, baseMs: 1000, maxMs: 30000 },
    })
  })

  test("the model is a provider reference, not a name", () => {
    expect(Settings.Info.safeParse({ model: { provider: "prv_1", id: "gpt-4.1-mini" } }).success).toBe(true)
    expect(Settings.Info.safeParse({ model: "gpt-4.1-mini" }).success).toBe(false)
    expect(Settings.Info.safeParse({ model: { provider: "OpenAI", id: "x" } }).success).toBe(false)
    expect(Settings.Info.safeParse({ defaultAgent: "assistant" }).success).toBe(false)
  })

  test("has no pricing or mcp", () => {
    const settings = Settings.Info.parse({ pricing: { x: 1 }, mcp: {} })
    expect("pricing" in settings).toBe(false)
    expect("mcp" in settings).toBe(false)
  })
})

describe("Provider.Info", () => {
  const base = { id: "prv_1", name: "OpenRouter", type: "openai" as const }

  test("applies defaults", () => {
    expect(Provider.Info.parse(base)).toEqual({
      ...base,
      baseURL: null,
      key: null,
      headers: {},
      models: [],
      retry: {},
      streaming: true,
      strictTools: true,
      enabled: true,
    })
  })

  test("takes a key reference, headers and models", () => {
    const info = Provider.Info.parse({
      ...base,
      baseURL: "https://openrouter.ai/api/v1",
      key: { secret: "OPENROUTER_KEY" },
      headers: { "X-Org": "${secret:ORG}" },
      models: [{ id: "anthropic/claude-sonnet-5-5" }],
    })
    expect(info.models[0]!.enabled).toBe(true)
  })

  test("rejects an unknown type, a plain key and a bad URL", () => {
    expect(Provider.Info.safeParse({ ...base, type: "gemini" }).success).toBe(false)
    expect(Provider.Info.safeParse({ ...base, key: "sk-123" }).success).toBe(false)
    expect(Provider.Info.safeParse({ ...base, baseURL: "not a url" }).success).toBe(false)
  })

  test("the input takes a write-only apiKey and the info never keeps one", () => {
    expect(Provider.Input.parse({ name: "A", type: "anthropic", apiKey: "sk-1" }).apiKey).toBe("sk-1")
    expect("apiKey" in Provider.Info.parse({ ...base, apiKey: "sk-1" })).toBe(false)
  })
})

describe("McpServer.Info", () => {
  test("parses a command and a URL server", () => {
    const stdio = McpServer.Info.parse({
      id: "mcp_1",
      name: "github",
      transport: { type: "stdio", command: "npx", env: { TOKEN: "${secret:GITHUB_TOKEN}" } },
    })
    expect(stdio.transport).toMatchObject({ args: [], env: { TOKEN: "${secret:GITHUB_TOKEN}" } })
    expect(
      McpServer.Info.parse({ id: "mcp_2", name: "docs", transport: { type: "http", url: "https://x.test/mcp" } })
        .enabled,
    ).toBe(true)
  })

  test("rejects a bad name, a missing command and a con_ ID", () => {
    const transport = { type: "stdio", command: "x" }
    expect(McpServer.Info.safeParse({ id: "mcp_1", name: "a b", transport }).success).toBe(false)
    expect(McpServer.Info.safeParse({ id: "con_1", name: "a", transport }).success).toBe(false)
    expect(
      McpServer.Info.safeParse({ id: "mcp_1", name: "a", transport: { type: "stdio", command: "" } }).success,
    ).toBe(false)
  })
})

describe("HttpTool.Info", () => {
  test("applies defaults", () => {
    const tool = HttpTool.Info.parse({
      id: "htl_1",
      name: "get_order",
      description: "Look up an order",
      url: "https://x/{id}",
    })
    expect(tool).toMatchObject({ method: "GET", readOnly: false, maxResponseChars: 16000, body: null, allowHosts: [] })
    expect(tool.parameters).toEqual({ type: "object", properties: {} })
  })

  test("rejects a bad name and an unknown method", () => {
    const base = { id: "htl_1", name: "ok", description: "d", url: "u" }
    expect(HttpTool.Info.safeParse({ ...base, name: "Get-Order" }).success).toBe(false)
    expect(HttpTool.Info.safeParse({ ...base, method: "TRACE" }).success).toBe(false)
  })
})

describe("Library", () => {
  test("skills and instructions use their own prefixes", () => {
    expect(Library.Skill.parse({ id: "skl_1", name: "pdf", body: "..." }).description).toBe("")
    expect(Library.Instruction.safeParse({ id: "inb_1", name: "AGENTS.md", body: "x" }).success).toBe(true)
    expect(Library.Instruction.safeParse({ id: "ins_1", name: "x", body: "x" }).success).toBe(false)
    expect(Library.Skill.safeParse({ id: "inb_1", name: "x", body: "x" }).success).toBe(false)
  })
})

describe("JsonSchema.Strict", () => {
  const output = {
    type: "object",
    properties: {
      title: { type: "string", description: "Short title" },
      priority: { type: "string", enum: ["low", "high"] },
      tags: { type: "array", items: { type: "string" } },
      due: { type: ["string", "null"] },
      owner: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
        additionalProperties: false,
      },
    },
    required: ["title", "priority", "tags", "due", "owner"],
    additionalProperties: false,
  }

  test("accepts the strict subset", () => {
    expect(JsonSchema.StrictObject.safeParse(output).success).toBe(true)
  })

  test("rejects a property that is not required", () => {
    expect(JsonSchema.StrictObject.safeParse({ ...output, required: ["title"] }).success).toBe(false)
  })

  test("rejects open objects, $ref, oneOf and formats", () => {
    expect(JsonSchema.StrictObject.safeParse({ ...output, additionalProperties: true }).success).toBe(false)
    expect(JsonSchema.Strict.safeParse({ $ref: "#/x" }).success).toBe(false)
    expect(JsonSchema.Strict.safeParse({ type: "string", format: "email" }).success).toBe(false)
    expect(JsonSchema.Strict.safeParse({ oneOf: [{ type: "string" }] }).success).toBe(false)
  })

  test("rejects an array without items and a nested violation", () => {
    expect(JsonSchema.Strict.safeParse({ type: "array" }).success).toBe(false)
    const nested = { ...output, properties: { ...output.properties, tags: { type: "array" } } }
    expect(JsonSchema.StrictObject.safeParse(nested).success).toBe(false)
  })

  test("the top level must be an object", () => {
    expect(JsonSchema.StrictObject.safeParse({ type: "string" }).success).toBe(false)
  })
})

describe("AgentSpec.Info", () => {
  const minimal = { id: "agt_1", name: "researcher" }

  test("applies defaults", () => {
    expect(AgentSpec.Info.parse(minimal)).toEqual({
      ...minimal,
      description: "",
      prompt: "",
      model: null,
      tools: [],
      subagents: [],
      permission: {},
      limits: {},
      mode: "primary",
      output: null,
      hooks: [],
      skills: [],
      instructions: [],
      starters: [],
    })
  })

  test("parses a full spec with every tool reference kind", () => {
    const spec = AgentSpec.Info.parse({
      ...minimal,
      model: { provider: "prv_1", id: "gpt-4.1-mini", temperature: 0.2 },
      tools: [
        { pack: "files", tools: ["read_file"], options: { folder: "docs" } },
        { http: "htl_1" },
        { mcp: "mcp_1" },
      ],
      subagents: ["agt_2"],
      permission: { write_file: "ask" },
      limits: { maxSteps: 5, budget: { maxTokens: 50000 } },
      mode: "all",
      output: {
        schema: { type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false },
      },
      hooks: [{ kind: "plan_mode" }],
      skills: "*",
      instructions: ["inb_1"],
    })
    expect(spec.tools).toHaveLength(3)
    expect(spec.skills).toBe("*")
  })

  test("rejects names as references, wrong prefixes and mixed tool refs", () => {
    expect(AgentSpec.Info.safeParse({ ...minimal, subagents: ["helper"] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, skills: ["pdf"] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, instructions: ["skl_1"] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, model: { provider: "gpt", id: "x" } }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, tools: [{ http: "con_1" }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, tools: [{ pack: "files", http: "htl_1" }] }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, name: "has space" }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, mode: "admin" }).success).toBe(false)
  })

  test("rejects an output schema outside the strict subset and bad limits", () => {
    expect(AgentSpec.Info.safeParse({ ...minimal, output: { schema: { type: "object" } } }).success).toBe(false)
    expect(AgentSpec.Info.safeParse({ ...minimal, limits: { maxSteps: 0 } }).success).toBe(false)
  })

  test("the input has no ID", () => {
    expect(AgentSpec.Input.safeParse({ name: "a" }).success).toBe(true)
  })
})

describe("Change", () => {
  test("parses an entry and a conflict body", () => {
    const entry = Change.Entry.parse({
      id: "chg_1",
      source: "web",
      note: null,
      reverts: null,
      createdAt: "t",
      versions: [
        { id: "settings", version: 2 },
        { id: "agt_1", version: 1 },
      ],
    })
    expect(entry.versions).toHaveLength(2)
    expect(
      Change.Conflict.safeParse({ error: { code: "conflict", message: "stale" }, current: { etag: 4, data: {} } })
        .success,
    ).toBe(true)
  })

  test("rejects a bad source, a zero version and a non-conflict code", () => {
    const entry = { id: "chg_1", source: "web", note: null, reverts: null, createdAt: "t", versions: [] }
    expect(Change.Entry.safeParse({ ...entry, source: "cli" }).success).toBe(false)
    expect(Change.Entry.safeParse({ ...entry, versions: [{ id: "agt_1", version: 0 }] }).success).toBe(false)
    expect(
      Change.Conflict.safeParse({ error: { code: "bad_request", message: "x" }, current: { etag: 1 } }).success,
    ).toBe(false)
  })
})

describe("TestCase", () => {
  test("parses checks and rejects an empty list or unknown check", () => {
    const base = { id: "tst_1", agentID: "agt_1", name: "n", task: "do it", createdAt: "t", updatedAt: "t" }
    const parsed = TestCase.Info.parse({
      ...base,
      checks: [
        { type: "status", is: "completed" },
        { type: "answer_contains", text: "ok" },
      ],
    })
    expect(parsed.checks[1]).toMatchObject({ ignoreCase: false })
    expect(TestCase.Info.safeParse({ ...base, checks: [] }).success).toBe(false)
    expect(TestCase.Info.safeParse({ ...base, checks: [{ type: "vibes" }] }).success).toBe(false)
    expect(TestCase.Info.safeParse({ ...base, checks: [{ type: "status", is: "exploded" }] }).success).toBe(false)
  })
})

describe("Setup.Info", () => {
  test("lists what is missing", () => {
    expect(Setup.Info.parse({ ready: false, missing: ["provider", "agent"] }).unreadableSecrets).toEqual([])
    expect(Setup.Info.safeParse({ ready: false, missing: ["coffee"] }).success).toBe(false)
  })
})
