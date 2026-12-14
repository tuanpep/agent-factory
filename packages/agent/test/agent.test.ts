import { describe, expect, test } from "bun:test"

import { Agent } from "../src/agent"

const base = { name: "a", description: "d", prompt: "p", tools: [] }

describe("Agent", () => {
  test("define defaults the ID to the name, maxSteps to 10 and mode to primary", () => {
    expect(Agent.define(base)).toEqual({ ...base, id: "a", maxSteps: 10, mode: "primary" })
    expect(Agent.define({ ...base, maxSteps: 3, mode: "subagent" })).toMatchObject({ maxSteps: 3, mode: "subagent" })
  })

  test("registry looks agents up and lists them in order", () => {
    const registry = Agent.registry([Agent.define(base), Agent.define({ ...base, name: "b" })])
    expect(registry.get("b")?.name).toBe("b")
    expect(registry.get("c")).toBeUndefined()
    expect(Agent.registry([Agent.define({ ...base, id: "agt_1" })]).get("agt_1")?.name).toBe("a")
    expect(registry.list().map((agent) => agent.name)).toEqual(["a", "b"])
  })

  test("default is the first agent that takes tasks from people", () => {
    const registry = Agent.registry([
      Agent.define({ ...base, name: "helper", mode: "subagent" }),
      Agent.define({ ...base, name: "main", mode: "all" }),
      Agent.define({ ...base, name: "other" }),
    ])
    expect(registry.default().name).toBe("main")
  })

  test("duplicate names and a registry without a primary agent are errors", () => {
    expect(() => Agent.registry([Agent.define(base), Agent.define(base)])).toThrow("Duplicate")
    expect(() => Agent.registry([Agent.define({ ...base, mode: "subagent" })])).toThrow("primary")
    expect(() => Agent.registry([])).toThrow("primary")
  })
})
