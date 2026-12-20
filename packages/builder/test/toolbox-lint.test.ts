import { describe, expect, test } from "bun:test"

import { Toolbox } from "@xone/contracts/toolbox"

import { ToolboxLint } from "../src/toolbox-lint"

function operation(overrides: Record<string, unknown> = {}) {
  return {
    name: "get_order",
    description: "Look up one order by its ID.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string", description: "Order ID." } },
    },
    fixed: { query: {} },
    response: {},
    risk: "read",
    ...overrides,
  }
}

function spec(operations: Record<string, unknown>[] = [operation()], overrides: Record<string, unknown> = {}) {
  return Toolbox.Spec.parse({
    name: "orders",
    description: "Read orders.",
    category: "orders",
    prefix: "orders",
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://api.example.com",
        operations,
      },
    ],
    ...overrides,
  })
}

describe("description rules", () => {
  test("a clean strict spec has no findings and does not block", () => {
    const findings = ToolboxLint.lintSpec(spec())
    expect(findings).toEqual([])
    expect(ToolboxLint.blocks(findings)).toBe(false)
  })

  test("missing or blank tool descriptions are errors", () => {
    const findings = ToolboxLint.lintSpec(spec([operation({ description: " " })]))
    expect(findings).toEqual([
      {
        severity: "error",
        path: ["sources", 0, "operations", 0, "description"],
        message: expect.stringContaining("Add a description"),
      },
    ])
  })

  test("descriptions that only repeat the operation or full tool name are errors", () => {
    for (const description of ["get_order", "Get order.", "orders_get_order"]) {
      const findings = ToolboxLint.lintSpec(spec([operation(), operation({ description })]))
      expect(findings).toEqual([
        {
          severity: "error",
          path: ["sources", 0, "operations", 1, "description"],
          message: expect.stringContaining("repeating its name"),
        },
      ])
    }
  })

  test("a description with only punctuation is not useful", () => {
    const findings = ToolboxLint.lintSpec(spec([operation({ description: "!!!" })]))
    expect(findings).toEqual([
      {
        severity: "error",
        path: ["sources", 0, "operations", 0, "description"],
        message: expect.stringContaining("instead of repeating its name"),
      },
    ])
  })
})

describe("parameter rules", () => {
  test("every parameter, including nested object properties, must be described", () => {
    const findings = ToolboxLint.lintSpec(
      spec([
        operation({
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              id: { type: "string" },
              filter: {
                type: "object",
                description: "Filter options.",
                additionalProperties: false,
                properties: { status: { type: "string" } },
              },
              items: {
                type: "array",
                description: "Items to include.",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: { sku: { type: "string", description: " " } },
                },
              },
            },
          },
        }),
      ]),
    )
    expect(findings.map((finding) => finding.path)).toEqual([
      ["sources", 0, "operations", 0, "parameters", "properties", "id", "description"],
      ["sources", 0, "operations", 0, "parameters", "properties", "filter", "properties", "status", "description"],
      ["sources", 0, "operations", 0, "parameters", "properties", "items", "items", "properties", "sku", "description"],
    ])
    expect(findings.every((finding) => finding.severity === "error")).toBe(true)
  })

  test("descriptions on nested parameters satisfy the rule", () => {
    const findings = ToolboxLint.lintSpec(
      spec([
        operation({
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              id: { type: "string", description: "Order ID." },
              filter: {
                type: "object",
                description: "Filter options.",
                additionalProperties: false,
                properties: { status: { type: "string", description: "Order status." } },
              },
            },
          },
        }),
      ]),
    )
    expect(findings).toEqual([])
  })

  test("every object schema must be strict at every depth", () => {
    const findings = ToolboxLint.lintSpec(
      spec([
        operation({
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "Order ID." },
              filter: {
                type: "object",
                description: "Filter options.",
                additionalProperties: true,
                properties: { status: { type: "string", description: "Order status." } },
              },
              items: {
                type: "array",
                description: "Items to include.",
                items: {
                  type: "object",
                  description: "One item.",
                  properties: { sku: { type: "string", description: "Stock code." } },
                },
              },
            },
          },
        }),
      ]),
    )
    expect(findings.map((finding) => finding.path)).toEqual([
      ["sources", 0, "operations", 0, "parameters", "additionalProperties"],
      ["sources", 0, "operations", 0, "parameters", "properties", "filter", "additionalProperties"],
      ["sources", 0, "operations", 0, "parameters", "properties", "items", "items", "additionalProperties"],
    ])
    expect(findings.every((finding) => finding.message.includes("additionalProperties: false"))).toBe(true)
  })

  test("root parameters must be an object schema", () => {
    const findings = ToolboxLint.lintSpec(
      spec([operation({ parameters: { type: "string", description: "Not an object." } })]),
    )
    expect(findings).toEqual([
      {
        severity: "error",
        path: ["sources", 0, "operations", 0, "parameters", "type"],
        message: expect.stringContaining("must be an object schema"),
      },
    ])
  })

  test("free-form URL and header parameters are errors", () => {
    const parameters = {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "Order ID." },
        content_type: { type: "string", description: "Media type." },
        url: { type: "string", description: "Where to send the request." },
        callbackUrl: { type: "string", description: "Callback address." },
        endpoint: { type: "string", description: "Destination." },
        headers: { type: "string", description: "Extra headers." },
        request_headers: { type: "string", description: "Extra headers." },
        authorization: { type: "string", description: "Auth value." },
        nested: {
          type: "object",
          description: "Nested options.",
          additionalProperties: false,
          properties: { targetUri: { type: "string", description: "Target." } },
        },
      },
    }
    const findings = ToolboxLint.lintSpec(spec([operation({ parameters })]))
    expect(findings.map((finding) => finding.path)).toEqual([
      ["sources", 0, "operations", 0, "parameters", "properties", "url"],
      ["sources", 0, "operations", 0, "parameters", "properties", "callbackUrl"],
      ["sources", 0, "operations", 0, "parameters", "properties", "endpoint"],
      ["sources", 0, "operations", 0, "parameters", "properties", "headers"],
      ["sources", 0, "operations", 0, "parameters", "properties", "request_headers"],
      ["sources", 0, "operations", 0, "parameters", "properties", "authorization"],
      ["sources", 0, "operations", 0, "parameters", "properties", "nested", "properties", "targetUri"],
    ])
    const urlFinding = findings.find((finding) => finding.path.at(-1) === "url")!
    expect(urlFinding.message).toContain("URL")
    const headerFinding = findings.find((finding) => finding.path.at(-1) === "headers")!
    expect(headerFinding.message).toContain("header")
    expect(findings.every((finding) => finding.severity === "error")).toBe(true)
  })
})

describe("name length rule", () => {
  test("full tool names longer than 64 characters are errors", () => {
    const prefix = "p".repeat(24)
    const tooLong = "o".repeat(40)
    const findings = ToolboxLint.lintSpec(spec([operation({ name: tooLong })], { prefix, name: "long" }))
    expect(findings).toEqual([
      {
        severity: "error",
        path: ["sources", 0, "operations", 0, "name"],
        message: expect.stringContaining("65 characters"),
      },
    ])

    const exact = "o".repeat(39)
    expect(ToolboxLint.lintSpec(spec([operation({ name: exact })], { prefix, name: "long" }))).toEqual([])
  })
})

describe("agent tool count warning", () => {
  test("twenty tools pass and more produce one warning that does not block", () => {
    expect(ToolboxLint.lintAgentTools(20)).toEqual([])
    const findings = ToolboxLint.lintAgentTools(21)
    expect(findings).toEqual([
      {
        severity: "warning",
        path: ["tools"],
        message: expect.stringContaining("21 tools"),
      },
    ])
    expect(ToolboxLint.blocks(findings)).toBe(false)
    expect(ToolboxLint.lintAgentTools(Array.from({ length: 21 }, (_, index) => index))).toEqual(findings)
  })

  test("errors block while warnings do not", () => {
    expect(ToolboxLint.blocks(ToolboxLint.lintSpec(spec([operation({ description: "get_order" })])))).toBe(true)
    expect(ToolboxLint.blocks(ToolboxLint.lintAgentTools(50))).toBe(false)
  })
})

describe("lintDefinition", () => {
  test("lints a compiled model-facing tool definition", () => {
    const clean = {
      name: "orders_get_order",
      description: "Look up one order by its ID.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { id: { type: "string", description: "Order ID." } },
      },
    }
    expect(ToolboxLint.lintDefinition(clean)).toEqual([])

    const findings = ToolboxLint.lintDefinition({
      name: "x".repeat(65),
      description: "x".repeat(65),
      parameters: {
        type: "object",
        additionalProperties: true,
        properties: { url: { type: "string" } },
      },
    })
    expect(findings.every((finding) => finding.severity === "error")).toBe(true)
    expect(findings.map((finding) => finding.path.join("."))).toEqual([
      "description",
      "name",
      "parameters.additionalProperties",
      "parameters.properties.url",
      "parameters.properties.url.description",
    ])
  })
})
