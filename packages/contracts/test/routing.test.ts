import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"

const prompt = "prm_00000000-0000-7000-8000-000000000001"
const rule = (id: string, field: string, values: unknown[]) => ({ id, when: [{ field, in: values }] })
const INPUT = {
  schema: { type: "object", properties: { topic: { type: "string", enum: ["travel", "meals"] } } },
}

function issues(rules: object[], extra: object = {}) {
  const parsed = AgentSpec.Input.safeParse({
    name: "clerk",
    io: { input: INPUT },
    routing: { rules, default: { prompts: [prompt] } },
    ...extra,
  })
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join("."))
}

describe("routing rules", () => {
  test("may overlap, and keep their order", () => {
    expect(issues([rule("admins", "user.role", ["admin"]), rule("eu", "user.region", ["eu"])])).toEqual([])
    expect(issues([rule("some", "user.region", ["eu"]), rule("more", "user.region", ["eu", "us"])])).toEqual([])
  })

  test("are refused when their order or IDs are ambiguous", () => {
    expect(issues([rule("wide", "user.region", ["eu", "us"]), rule("narrow", "user.region", ["eu"])])).toEqual([
      "routing.rules.1.when",
    ])
    expect(issues([rule("eu", "user.region", ["eu"]), rule("eu", "user.region", ["us"])])).toEqual([
      "routing.rules.1.id",
    ])
    expect(issues([rule("default", "user.region", ["eu"])])).toEqual(["routing.rules.0.id"])
    const twice = { field: "user.region", in: ["eu"] }
    expect(issues([{ id: "twice", when: [twice, twice] }])).toEqual(["routing.rules.0.when.1"])
  })

  test("are refused when they name something unknown", () => {
    for (const [field, value] of [
      ["user.role", "owner"],
      ["user.region", "EU West"],
      ["run.origin", "email"],
      ["input.missing", "x"],
      ["input.topic", "hotels"],
    ] as const)
      expect(issues([rule("r", field, [value])])).toEqual(["routing.rules.0.when.0"])
    expect(issues([rule("r", "user.email", ["a@example.test"])])).toContain("routing.rules.0.when.0.field")
  })

  test("cannot grant tools or permissions", () => {
    for (const grant of [{ tools: [] }, { permission: { "*": "allow" } }, { policies: [] }])
      expect(issues([{ ...rule("r", "user.region", ["eu"]), ...grant }])).toContain("routing.rules.0")
  })
})
