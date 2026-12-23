import { describe, expect, test } from "bun:test"

import { Info } from "@xone/contracts/agent-spec"

import { AgentSpec } from "../src/agent-spec"

const providerA = "prv_00000000-0000-7000-8000-000000000001"
const providerB = "prv_00000000-0000-7000-8000-000000000002"

function setup(
  extra: Partial<Info> = {},
  providers: Record<string, { pricing?: Record<string, { contextTokens?: number }> }> = {},
) {
  const spec = Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "assistant",
    provider: providerA,
    model: "large",
    ...extra,
  })
  const catalog: AgentSpec.Catalog = {
    agent: () => undefined,
    item: () => undefined,
    toolbox: () => ({ error: "Unknown toolbox" }),
    readFile: async () => "",
    provider: (id) =>
      id === providerA
        ? {
            name: "A",
            models: ["large"],
            pricing: { large: { contextTokens: 128_000 } },
            ...providers[providerA],
          }
        : id === providerB
          ? {
              name: "B",
              models: ["small", "mid"],
              pricing: { small: { contextTokens: 8_000 } },
              ...providers[providerB],
            }
          : undefined,
  }
  return AgentSpec.compile(spec, catalog, { maxSteps: 5, policy: {}, noRemember: [] })
}

describe("AgentSpec fallbacks", () => {
  test("compiles fallbacks into the agent", () => {
    const result = setup({ fallbacks: [{ provider: providerB, model: "mid" }] })
    if ("errors" in result) throw new Error(JSON.stringify(result.errors))
    expect(result.agent.fallbacks).toEqual([{ provider: providerB, model: "mid" }])
  })

  test("keeps the spec valid without fallbacks", () => {
    const result = setup()
    if ("errors" in result) throw new Error(JSON.stringify(result.errors))
    expect(result.agent.fallbacks).toBeUndefined()
    expect(result.warnings).toEqual([])
  })

  test("requires a primary provider before fallbacks", () => {
    const result = setup({ provider: undefined, model: undefined, fallbacks: [{ provider: providerB, model: "mid" }] })
    expect("errors" in result && result.errors).toContainEqual({
      path: ["fallbacks"],
      message: "Select a model provider before adding fallback models",
    })
  })

  test("rejects an unknown fallback provider and model", () => {
    const unknown = setup({ fallbacks: [{ provider: "prv_00000000-0000-7000-8000-000000000009", model: "mid" }] })
    expect("errors" in unknown && unknown.errors).toContainEqual({
      path: ["fallbacks", 0, "provider"],
      message: "Unknown model provider 'prv_00000000-0000-7000-8000-000000000009'",
    })
    const missing = setup({ fallbacks: [{ provider: providerB, model: "nope" }] })
    expect("errors" in missing && missing.errors).toContainEqual({
      path: ["fallbacks", 0, "model"],
      message: "Model 'nope' is not available in provider 'B'",
    })
  })

  test("warns when a fallback has no price", () => {
    const result = setup({ fallbacks: [{ provider: providerB, model: "mid" }] })
    if ("errors" in result) throw new Error(JSON.stringify(result.errors))
    expect(result.warnings).toContainEqual({
      path: ["fallbacks", 0, "model"],
      message: "Fallback model 'mid' has no price configured; its cost counts as 0",
    })
  })

  test("warns when a fallback has a much smaller context, not when it is comparable", () => {
    const small = setup({ fallbacks: [{ provider: providerB, model: "small" }] })
    if ("errors" in small) throw new Error(JSON.stringify(small.errors))
    expect(small.warnings.map((warning) => warning.message)).toContain(
      "Fallback model 'small' has a much smaller context (8000 tokens) than 'large' (128000 tokens)",
    )
    const mid = setup(
      { fallbacks: [{ provider: providerB, model: "mid" }] },
      { [providerB]: { pricing: { mid: { contextTokens: 64_000 } } } },
    )
    if ("errors" in mid) throw new Error(JSON.stringify(mid.errors))
    expect(mid.warnings.filter((warning) => warning.message.includes("smaller context"))).toEqual([])
  })

  test("accepts at most 3 fallbacks", () => {
    const three = Array.from({ length: 3 }, () => ({ provider: providerB, model: "mid" }))
    expect(
      Info.safeParse({ id: "agt_00000000-0000-7000-8000-000000000001", name: "a", fallbacks: three }).success,
    ).toBe(true)
    const four = [...three, { provider: providerB, model: "mid" }]
    expect(Info.safeParse({ id: "agt_00000000-0000-7000-8000-000000000001", name: "a", fallbacks: four }).success).toBe(
      false,
    )
  })
})

describe("AgentSpec prompt sections", () => {
  test("marks the skill listing so the context record counts it apart", () => {
    const spec = Info.parse({
      id: "agt_00000000-0000-7000-8000-000000000001",
      name: "assistant",
      prompt: "Follow the rules.",
      skills: ["skl_00000000-0000-7000-8000-000000000001"],
    })
    const result = AgentSpec.compile(
      spec,
      {
        agent: () => undefined,
        item: () => ({
          kind: "skill",
          id: "skl_00000000-0000-7000-8000-000000000001",
          name: "travel",
          description: "Travel rules",
          spec: { body: "Body", files: [] },
        }),
        toolbox: () => ({ error: "Unknown toolbox" }),
        readFile: async () => "",
      } as unknown as AgentSpec.Catalog,
      { maxSteps: 5, policy: {}, noRemember: [] },
    )
    if ("errors" in result) throw new Error(JSON.stringify(result.errors))
    const [section] = result.agent.promptSections!
    expect(section).toMatchObject({ category: "skills" })
    expect(result.agent.prompt).toContain(section!.text)
  })
})
