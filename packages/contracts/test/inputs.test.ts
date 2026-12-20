import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Inputs } from "../src/inputs"
import { Run } from "../src/run"
import { Trigger } from "../src/trigger"

describe("declared run inputs contracts", () => {
  test("an agent declares an input schema and accepted files", () => {
    const io = {
      input: {
        schema: {
          type: "object",
          properties: {
            from: { type: "string", format: "date", title: "From" },
            region: { type: "string", enum: ["EU", "US"] },
          },
          required: ["from"],
          additionalProperties: false,
        },
        files: { accept: ["text/csv", ".pdf"], min: 1, max: 3, description: "Source files" },
      },
    }
    expect(AgentSpec.Info.parse({ id: "agt_00000000-0000-7000-8000-000000000001", name: "a", io }).io).toEqual(io)
    expect(
      AgentSpec.Input.safeParse({ name: "a", io: { input: { files: { accept: [".csv"], min: 3, max: 2 } } } }).success,
    ).toBe(false)
    expect(AgentSpec.Input.safeParse({ name: "a", io: { input: { files: { accept: ["bad type"] } } } }).success).toBe(
      false,
    )
  })

  test("a run can pass declared inputs without a task, but needs one or the other", () => {
    expect(Run.CreateInput.parse({ inputs: { from: "2026-01-01" } }).inputs).toEqual({ from: "2026-01-01" })
    expect(Run.CreateInput.safeParse({}).success).toBe(false)
    expect(Run.CreateInput.safeParse({ task: "  " }).success).toBe(false)
  })

  test("form fields are read from a JSON Schema for browser forms", () => {
    const fields = Inputs.formFields({
      type: "object",
      properties: {
        from: { type: "string", format: "date", title: "From date" },
        region: { type: "string", enum: ["EU", "US"], description: "Region" },
        limit: { type: "integer" },
        dryRun: { type: "boolean" },
      },
      required: ["from", "region"],
    })
    expect(fields).toEqual([
      {
        name: "from",
        kind: "string",
        label: "From date",
        required: true,
        format: "date",
      },
      {
        name: "region",
        kind: "enum",
        label: "region",
        description: "Region",
        required: true,
        options: [
          { value: "EU", label: "EU", raw: "EU" },
          { value: "US", label: "US", raw: "US" },
        ],
      },
      { name: "limit", kind: "integer", label: "limit", required: false },
      { name: "dryRun", kind: "boolean", label: "dryRun", required: false },
    ])
    expect(Inputs.missingRequired(fields, { from: "" })).toEqual(["from", "region"])
    expect(Inputs.collect(fields, { from: "2026-01-01", region: "EU", limit: 2 })).toEqual({
      from: "2026-01-01",
      region: "EU",
      limit: 2,
    })
  })
})

describe("trigger input mapping contracts", () => {
  test("a webhook maps JSON pointers from its body and validates pointer syntax", () => {
    const trigger = Trigger.Input.parse({
      kind: "webhook",
      inputMap: { from: "/order/from", customer: "/customer" },
      runAs: "usr_00000000-0000-7000-8000-000000000001",
    })
    expect(trigger.inputMap).toEqual({ from: "/order/from", customer: "/customer" })
    expect(
      Trigger.Input.safeParse({
        kind: "webhook",
        inputMap: { from: "order.from" },
        runAs: "usr_00000000-0000-7000-8000-000000000001",
      }).success,
    ).toBe(false)
    const mapped = Trigger.mapBody({ order: { from: "2026-01-01" }, customer: "Ada" }, trigger.inputMap ?? {})
    expect(mapped).toEqual({ inputs: { from: "2026-01-01", customer: "Ada" } })
    expect(Trigger.mapBody({ order: {} }, { from: "/order/from" })).toEqual({
      error: "Missing field at '/order/from' in the webhook body for input 'from'",
    })
  })

  test("scheduled triggers resolve computed inputs", () => {
    const trigger = Trigger.Input.parse({
      kind: "cron",
      schedule: "0 9 * * *",
      inputs: {
        now: { computed: "now" },
        today: { computed: "today" },
        lastRunAt: { computed: "lastRunAt" },
        region: "EU",
      },
      runAs: "usr_00000000-0000-7000-8000-000000000001",
    })
    expect(
      Trigger.resolveInputs(trigger.inputs ?? {}, {
        now: "2026-01-02T09:00:00.000Z",
        lastRunAt: "2026-01-01T09:00:00.000Z",
      }),
    ).toEqual({
      now: "2026-01-02T09:00:00.000Z",
      today: "2026-01-02",
      lastRunAt: "2026-01-01T09:00:00.000Z",
      region: "EU",
    })
  })
})
