import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Id } from "../src/id"
import { Manifest } from "../src/manifest"

const skillID = "skl_00000000-0000-7000-8000-000000000001"
const promptID = "prm_00000000-0000-7000-8000-000000000002"
const policyID = "pol_00000000-0000-7000-8000-000000000003"
const agentID = "agt_00000000-0000-7000-8000-000000000004"
const hash = "a".repeat(64)

const skill: Manifest.Skill = {
  name: "leave-policy",
  description: "Answers questions about employee leave and time off.",
  metadata: { version: "3", category: "hr", "xone-id": skillID },
  body: "# Leave policy\n\nAsk HR.",
  files: [{ name: "handbook.pdf", content: "JVBERi0=" }],
}

const prompt: Manifest.Prompt = {
  name: "system-rules",
  description: "Shared instructions for all support agents.",
  metadata: { version: "5", category: "support", "xone-id": promptID },
  body: "You are a helpful support agent.",
}

const policy: Manifest.Policy = {
  apiVersion: "xone.dev/policy/v1",
  name: "spend-approval",
  description: "Ask before spending money.",
  category: "finance",
  version: 3,
  "xone-id": policyID,
  rules: {
    "payment_*": { "*": "ask", "receipt*.md": "allow" },
    read_file: "allow",
  },
  noRemember: ["payment_create"],
}

const agent: Manifest.AgentInfo = {
  apiVersion: "xone.dev/agent/v1",
  name: "travel-planner",
  description: "Plans trips and books within policy.",
  category: "travel",
  version: 4,
  "xone-id": agentID,
  mode: "primary",
  provider: "openai-default",
  model: "gpt-5",
  prompt: "You are the travel planner.",
  prompts: [{ prompt: "system-rules", label: "production" }],
  skills: [{ skill: "leave-policy", label: "production" }],
  policies: [{ policy: "spend-approval", version: 7 }],
  subagents: [{ agent: "booking", label: "production" }],
  tools: [
    {
      toolbox: "orders",
      version: "^1.4",
      tools: ["get_order"],
      discover: false,
      auth: { orders_key: "shared" },
    },
  ],
  permission: { "payment_*": "ask" },
  memory: { scope: "user_agent" },
  limits: { maxSteps: 12 },
  lock: [
    { kind: "skill", name: "leave-policy", label: "production", version: 3, hash },
    { kind: "prompt", name: "system-rules", label: "production", version: 2, hash },
    { kind: "policy", name: "spend-approval", version: 7, hash },
    { kind: "agent", name: "booking", label: "production", version: 2, hash },
  ],
}

describe("Manifest skill and prompt", () => {
  test("parses SKILL.md frontmatter, body and attached files with defaults", () => {
    const parsed = Manifest.Skill.parse(skill)
    expect(parsed).toMatchObject(skill)
    expect(
      Manifest.Skill.parse({
        name: "plain",
        description: "Minimal skill",
        metadata: {},
        files: [],
      }),
    ).toEqual({
      name: "plain",
      description: "Minimal skill",
      metadata: { category: "common" },
      body: "",
      files: [],
    })
    expect(Manifest.Skill.safeParse({ name: "plain", description: "Minimal skill", metadata: {} }).success).toBe(false)
  })

  test("SKILL.md standard frontmatter keys outside the mapping are ignored rather than stored", () => {
    const parsed = Manifest.Skill.parse({
      ...skill,
      license: "MIT",
      compatibility: "works with xone",
      "allowed-tools": ["Read"],
      metadata: { ...skill.metadata, author: "Ada" },
    })
    expect(parsed).not.toHaveProperty("license")
    expect(parsed).not.toHaveProperty("compatibility")
    expect(parsed).not.toHaveProperty("allowed-tools")
    expect(parsed.metadata).not.toHaveProperty("author")
  })

  test("refuses foreign top-level keys on skill and prompt manifests", () => {
    expect(Manifest.Skill.safeParse({ ...skill, apiVersion: "xone.dev/policy/v1", rules: {} }).success).toBe(false)
    expect(Manifest.Skill.safeParse({ ...skill, standardKey: true }).success).toBe(false)
    expect(Manifest.Prompt.safeParse({ ...prompt, standardKey: true }).success).toBe(false)
    expect(Manifest.Prompt.safeParse({ ...prompt, files: [] }).success).toBe(false)
  })

  test("refuses a reserved SKILL.md attachment and duplicate names case-insensitively", () => {
    expect(Manifest.Skill.safeParse({ ...skill, files: [{ name: "skill.md", content: "x" }] }).success).toBe(false)
    expect(
      Manifest.Skill.safeParse({
        ...skill,
        files: [
          { name: "Policy.pdf", content: "x" },
          { name: "policy.pdf", content: "y" },
        ],
      }).success,
    ).toBe(false)
  })

  test("takes relative paths as attached file names", () => {
    const files = ["references/guide.md", "scripts/a/run.py", "assets/SKILL.md", "a b/c:d.txt", ".env.example"]
    const parsed = Manifest.Skill.parse({ ...skill, files: files.map((name) => ({ name, content: "x" })) })
    expect(parsed.files.map((file) => file.name)).toEqual(files)
  })

  test.each([
    "/etc/passwd",
    "../secret",
    "a/../../secret",
    "a/./b",
    "./a",
    "a//b",
    "a/",
    "a\\b",
    "..\\secret",
    "C:/windows",
    "c:file",
    "a\u0000b",
    "a/b\n.md",
    "a\u007f",
    "SKILL.md",
    "Skill.MD",
    "skill.md/notes.txt",
  ])("refuses the attached file name %j", (name) => {
    expect(Manifest.Skill.safeParse({ ...skill, files: [{ name, content: "x" }] }).success).toBe(false)
  })

  test.each([
    ["references/a.md", "References/A.md"],
    ["a", "a/b"],
    ["a/b", "a"],
    ["Docs", "docs/guide.md"],
    ["x/y/z", "x/y"],
  ])("refuses %s beside %s", (first, second) => {
    const parsed = Manifest.Skill.safeParse({
      ...skill,
      files: [
        { name: first, content: "x" },
        { name: second, content: "y" },
      ],
    })
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["files", 1, "name"]])
  })

  test("drops extra string metadata on skills and prompts and refuses other values", () => {
    const metadata = { category: "hr", author: "Ada", "short-description": "Leave" }
    expect(Manifest.Skill.parse({ ...skill, metadata }).metadata).toEqual({ category: "hr" })
    expect(Manifest.Prompt.parse({ ...prompt, metadata }).metadata).toEqual({ category: "hr" })
    for (const value of [3, true, null, ["a"], { a: "b" }]) {
      expect(Manifest.Skill.safeParse({ ...skill, metadata: { author: value } }).success).toBe(false)
      expect(Manifest.Prompt.safeParse({ ...prompt, metadata: { author: value } }).success).toBe(false)
    }
  })

  test("parses a prompt Markdown manifest and requires a non-empty body", () => {
    const parsed = Manifest.Prompt.parse(prompt)
    expect(parsed).toMatchObject(prompt)
    expect(Manifest.Prompt.parse({ name: "short", description: "Short prompt", body: "Hi", metadata: {} })).toEqual({
      name: "short",
      description: "Short prompt",
      metadata: { category: "common" },
      body: "Hi",
    })
    expect(Manifest.Prompt.safeParse({ ...prompt, body: "" }).success).toBe(false)
    expect(Manifest.Prompt.parse({ ...prompt, license: "MIT", "allowed-tools": ["Read"] })).not.toHaveProperty(
      "license",
    )
    expect(Manifest.Prompt.parse({ ...prompt, compatibility: "works with xone" })).not.toHaveProperty("compatibility")
  })

  test("requires a description and a valid name for skill and prompt manifests", () => {
    expect(Manifest.Skill.safeParse({ ...skill, description: "" }).success).toBe(false)
    expect(Manifest.Prompt.safeParse({ ...prompt, description: "" }).success).toBe(false)
    expect(Manifest.Skill.safeParse({ ...skill, name: "Leave Policy" }).success).toBe(false)
    expect(Manifest.Skill.safeParse({ ...skill, metadata: { version: 3 } }).success).toBe(false)
  })
})

describe("Manifest policy", () => {
  test("parses the policy YAML shape with defaults", () => {
    expect(Manifest.Policy.parse(policy)).toEqual(policy)
    expect(
      Manifest.Policy.parse({
        apiVersion: "xone.dev/policy/v1",
        name: "baseline",
        rules: { "*": "ask" },
      }),
    ).toEqual({
      apiVersion: "xone.dev/policy/v1",
      name: "baseline",
      description: "",
      category: "common",
      rules: { "*": "ask" },
      noRemember: [],
    })
  })

  test("refuses a wrong apiVersion, unknown keys, and wrong ID or version kinds", () => {
    expect(Manifest.Policy.safeParse({ ...policy, apiVersion: "xone.dev/policy/v2" }).success).toBe(false)
    expect(Manifest.Policy.safeParse({ ...policy, extra: true }).success).toBe(false)
    expect(Manifest.Policy.safeParse({ ...policy, rules: { "*": "maybe" } }).success).toBe(false)
    expect(Manifest.Policy.safeParse({ ...policy, version: 0 }).success).toBe(false)
    expect(Manifest.Policy.safeParse({ ...policy, "xone-id": skillID }).success).toBe(false)
  })
})

describe("Manifest agent", () => {
  test("parses the agent YAML shape with defaults, references by name and lock", () => {
    expect(Manifest.AgentInfo.parse(agent)).toEqual(agent)
    const minimal = Manifest.AgentInfo.parse({
      apiVersion: "xone.dev/agent/v1",
      name: "researcher",
    })
    expect(minimal).toEqual({
      apiVersion: "xone.dev/agent/v1",
      name: "researcher",
      description: "",
      category: "common",
      mode: "primary",
      prompt: "",
      prompts: [],
      skills: [],
      policies: [],
      subagents: [],
      tools: [],
      permission: {},
      memory: { scope: "user_agent" },
      limits: {},
    })
  })

  test("requires a reference selector, one of label or version, and refuses MCP tool refs", () => {
    const base = { apiVersion: "xone.dev/agent/v1", name: "researcher" }
    expect(Manifest.AgentInfo.safeParse({ ...base, skills: [{ skill: "leave-policy" }] }).success).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({
        ...base,
        skills: [{ skill: "leave-policy", label: "production", version: 3 }],
      }).success,
    ).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({ ...base, skills: [{ skill: "leave-policy", label: "Production" }] }).success,
    ).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({
        ...base,
        tools: [{ mcp: "mcp_00000000-0000-7000-8000-000000000001", tools: ["search"] }],
      }).success,
    ).toBe(false)
  })

  test("toolbox refs use a toolbox name and a semver, range or channel", () => {
    const base = { apiVersion: "xone.dev/agent/v1", name: "researcher" }
    for (const version of ["1.4.2", "~1.4", "^1.4", "beta"]) {
      expect(Manifest.AgentInfo.safeParse({ ...base, tools: [{ toolbox: "orders", version }] }).success).toBe(true)
    }
    for (const version of [2, "1.4", ">=1.0.0", "Beta"]) {
      expect(Manifest.AgentInfo.safeParse({ ...base, tools: [{ toolbox: "orders", version }] }).success).toBe(false)
    }
  })

  test("is strict, validates lock hashes and keeps one lock entry per kind and name", () => {
    expect(Manifest.AgentInfo.safeParse({ ...agent, extra: true }).success).toBe(false)
    expect(Manifest.AgentInfo.safeParse({ ...agent, apiVersion: "xone.dev/agent/v2" }).success).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({ ...agent, lock: [{ kind: "skill", name: "x", version: 1, hash: "abc" }] }).success,
    ).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({
        ...agent,
        lock: [{ kind: "skill", name: "x", version: 1, hash }],
      }).success,
    ).toBe(true)
    expect(
      Manifest.AgentInfo.safeParse({
        ...agent,
        lock: [
          { kind: "skill", name: "x", version: 1, hash },
          { kind: "skill", name: "X", version: 2, hash },
        ],
      }).success,
    ).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({ ...agent, lock: [{ kind: "prompt", name: "x", version: 1, hash, label: "a" }] })
        .success,
    ).toBe(true)
  })

  test("refuses unknown nested keys in memory and limits", () => {
    expect(Manifest.AgentInfo.safeParse({ ...agent, limits: { maxStep: 12 } }).success).toBe(false)
    expect(
      Manifest.AgentInfo.safeParse({ ...agent, limits: { budget: { maxTokens: 100, extra: true } } }).success,
    ).toBe(false)
    expect(Manifest.AgentInfo.safeParse({ ...agent, memory: { scope: "user", owner: "me" } }).success).toBe(false)
    expect(Manifest.AgentInfo.safeParse({ ...agent, memory: { scope: "none", readOnly: true } }).success).toBe(true)
    expect(
      Manifest.AgentInfo.safeParse({ ...agent, limits: { maxSteps: 12, budget: { maxTokens: 100, maxCost: 1.5 } } })
        .success,
    ).toBe(true)
  })
})

describe("Manifest import and export inputs", () => {
  test("registry import takes a kind, strips export metadata and keeps the optional target", () => {
    const parsed = Manifest.RegistryImportInput.parse({
      kind: "skill",
      manifest: skill,
      itemID: Id.create("skill"),
      expectedDraftRevision: 2,
    })
    if (parsed.kind !== "skill") throw new Error("Expected a skill import")
    expect(parsed.manifest).not.toHaveProperty("version")
    expect(parsed.manifest.metadata).not.toHaveProperty("version")
    expect(parsed.manifest.metadata).not.toHaveProperty("xone-id")
    expect(parsed.manifest.metadata.category).toBe("hr")
    expect(parsed.manifest.name).toBe("leave-policy")
    expect(parsed).toMatchObject({ kind: "skill", expectedDraftRevision: 2 })

    const policyImport = Manifest.RegistryImportInput.parse({ kind: "policy", manifest: policy })
    if (policyImport.kind !== "policy") throw new Error("Expected a policy import")
    expect(policyImport.manifest).not.toHaveProperty("version")
    expect(policyImport.manifest).not.toHaveProperty("xone-id")
    expect(policyImport.manifest.rules).toEqual(policy.rules)

    const promptImport = Manifest.RegistryImportInput.parse({ kind: "prompt", manifest: prompt })
    if (promptImport.kind !== "prompt") throw new Error("Expected a prompt import")
    expect(promptImport.manifest.metadata).not.toHaveProperty("version")
    expect(promptImport.manifest.metadata).not.toHaveProperty("xone-id")
  })

  test("registry import refuses mcp items and mismatched kinds", () => {
    expect(Manifest.RegistryImportInput.safeParse({ kind: "mcp", manifest: policy }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "prompt", manifest: policy }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "skill", manifest: policy }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "prompt", manifest: skill }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "skill", manifest: prompt }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "policy", manifest: skill }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "policy", manifest: prompt }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "skill", manifest: agent }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "prompt", manifest: agent }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "policy", manifest: agent }).success).toBe(false)
    expect(Manifest.RegistryImportInput.safeParse({ kind: "skill", manifest: skill, extra: true }).success).toBe(false)
    expect(
      Manifest.RegistryImportInput.safeParse({
        kind: "skill",
        manifest: skill,
        itemID: Id.create("policy"),
      }).success,
    ).toBe(false)
  })

  test("agent import strips export metadata, keeps the lock and defaults locked to false", () => {
    const parsed = Manifest.AgentImportInput.parse({
      manifest: agent,
      agentID: Id.create("agent"),
      expectedDraftRevision: 4,
    })
    expect(parsed.manifest).not.toHaveProperty("version")
    expect(parsed.manifest).not.toHaveProperty("xone-id")
    expect(parsed.manifest.lock).toEqual(agent.lock)
    expect(parsed).toMatchObject({ expectedDraftRevision: 4, locked: false })
    expect(Manifest.AgentImportInput.parse({ manifest: agent, locked: true })).toMatchObject({ locked: true })
    expect(Manifest.AgentImportInput.safeParse({ manifest: agent, target: agentID }).success).toBe(false)
    expect(Manifest.AgentImportInput.safeParse({ manifest: skill }).success).toBe(false)
    expect(Manifest.AgentImportInput.safeParse({ manifest: prompt }).success).toBe(false)
    expect(Manifest.AgentImportInput.safeParse({ manifest: policy }).success).toBe(false)
  })

  test("export queries accept a version and the agent lock flag", () => {
    expect(Manifest.RegistryExportQuery.parse({})).toEqual({})
    expect(Manifest.RegistryExportQuery.parse({ version: "3" })).toEqual({ version: 3 })
    expect(Manifest.RegistryExportQuery.safeParse({ version: "0" }).success).toBe(false)
    expect(Manifest.AgentExportQuery.parse({ version: "4", lock: "true" })).toEqual({ version: 4, lock: "true" })
    expect(Manifest.AgentExportQuery.safeParse({ lock: "yes" }).success).toBe(false)
  })
})

describe("Manifest routes", () => {
  test("registry export and import routes are wired under the registry", () => {
    expect(Api.routes.registry.export).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/export",
    })
    expect(Api.routes.registry.export.query.parse({ version: "3" })).toEqual({ version: 3 })
    expect(Api.routes.registry.export.response.safeParse(policy).success).toBe(true)
    expect(Api.routes.registry.export.response.safeParse(skill).success).toBe(true)
    expect(Api.routes.registry.export.response.safeParse(prompt).success).toBe(true)
    expect(Api.routes.registry.import).toMatchObject({ method: "POST", path: "/api/registry/import" })
    expect(Api.routes.registry.import.body.safeParse({ kind: "policy", manifest: policy }).success).toBe(true)
    expect(Api.routes.registry.import.body.safeParse({ kind: "mcp", manifest: policy }).success).toBe(false)
    expect(Api.path(Api.routes.registry.export.path, { itemID: policyID })).toBe(`/api/registry/${policyID}/export`)
  })

  test("agent export and import routes are wired under agents", () => {
    expect(Api.routes.agent.export).toMatchObject({
      method: "GET",
      path: "/api/agents/:agentID/export",
    })
    expect(Api.routes.agent.export.query.parse({ lock: "true" })).toEqual({ lock: "true" })
    expect(Api.routes.agent.export.response.safeParse(agent).success).toBe(true)
    expect(Api.routes.agent.import).toMatchObject({ method: "POST", path: "/api/agents/import" })
    expect(Api.routes.agent.import.body.safeParse({ manifest: agent }).success).toBe(true)
    expect(Api.path(Api.routes.agent.export.path, { agentID: agentID })).toBe(`/api/agents/${agentID}/export`)
  })

  test("manifest schemas carry no credentials or secret values", () => {
    const parsed = Manifest.Policy.parse(policy)
    expect(parsed).not.toHaveProperty("secret")
    expect(JSON.stringify(Manifest.AgentInfo.parse(agent))).not.toContain("secret")
    expect(Manifest.Policy.safeParse({ ...policy, secret: "value" }).success).toBe(false)
    expect(Manifest.AgentInfo.safeParse({ ...agent, apiKey: "value" }).success).toBe(false)
  })
})
