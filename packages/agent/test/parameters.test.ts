import { expect, test } from "bun:test"
import { z } from "zod"

import { Tool } from "../src/tool"

const define = (input: z.ZodType) => Tool.define({ name: "t", description: "d", input, execute: async () => "" })

test("the model sees the shape and descriptions of the input, without its limits", () => {
  const input = z.object({
    text: z.string().trim().min(1).max(5).describe("One line."),
    count: z.number().int().nonnegative().nullish().describe("How many."),
    note: z.string().nullish(),
    unit: z.enum(["day", "week"]).nullable(),
    items: z.array(z.strictObject({ id: z.string().regex(/^a/) })),
  })
  expect(define(input).parameters).toEqual({
    type: "object",
    properties: {
      text: { type: "string", description: "One line." },
      count: { type: ["integer", "null"], description: "How many." },
      note: { type: ["string", "null"] },
      unit: { anyOf: [{ type: "string", enum: ["day", "week"] }, { type: "null" }] },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
          additionalProperties: false,
        },
      },
    },
    required: ["text", "count", "note", "unit", "items"],
    additionalProperties: false,
  })
})

test("limits left out of the schema are still checked on the arguments", () => {
  const registry = Tool.registry([define(z.object({ text: z.string().max(3) }))])
  expect(registry.prepare("t", '{"text":"long"}')).toMatchObject({ error: expect.stringContaining("text:") })
})

test.each([
  ["an optional property that refuses null", z.object({ a: z.object({ b: z.string().optional() }) }), "a.b: "],
  ["free-form keys", z.object({ map: z.record(z.string(), z.string()) }), "map: "],
  ["an unknown value", z.object({ any: z.unknown().nullable() }), "any: "],
  ["a date", z.object({ when: z.date() }), "when: "],
  ["a union of objects", z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]), "input: "],
  ["a tuple", z.object({ pair: z.tuple([z.string(), z.string()]) }), "pair: "],
])("%s is refused when the tool is defined", (_, input, where) => {
  expect(() => define(input)).toThrow(`Tool 't', ${where}`)
})

test("a tool that is not strict keeps the schema it came with", () => {
  const parameters = { type: "object", properties: { a: {} } }
  const tool = Tool.define({
    name: "t",
    description: "d",
    parameters,
    strict: false,
    input: z.record(z.string(), z.unknown()),
    execute: async () => "",
  })
  expect(tool.parameters).toBe(parameters)
})
