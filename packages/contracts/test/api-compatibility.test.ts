import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { ApiCompatibility } from "../src/api-compatibility"
import { ApiDocument } from "../src/api-document"

const security: ApiDocument.Security = { schemes: {}, of: () => [{ token: ["read"] }] }
const route: ApiDocument.Route = {
  method: "POST",
  path: "/api/things",
  public: true,
  tag: "Things",
  summary: "Make a thing",
  body: z.object({ name: z.string(), note: z.string().optional(), mode: z.enum(["a", "b"]).optional() }),
  response: z.object({ id: z.string(), state: z.enum(["on", "off"]), size: z.number().optional() }),
}
const build = (change: Partial<ApiDocument.Route> = {}, options: { security?: ApiDocument.Security } = {}) =>
  ApiDocument.create({ security, routes: { thing: { make: { ...route, ...change } } }, ...options })
const breaks = (change: Partial<ApiDocument.Route>, from: Partial<ApiDocument.Route> = {}) =>
  ApiCompatibility.breaking(build(from), build(change))

const body = (shape: z.ZodRawShape) => ({
  body: z.object({ name: z.string(), note: z.string().optional(), mode: z.enum(["a", "b"]).optional(), ...shape }),
})
const response = (shape: z.ZodRawShape) => ({
  response: z.object({ id: z.string(), state: z.enum(["on", "off"]), size: z.number().optional(), ...shape }),
})

describe("breaking changes", () => {
  test("the whole public API does not break itself", () => {
    const document = ApiDocument.create({ security })
    expect(ApiCompatibility.breaking(document, structuredClone(document))).toEqual([])
  })

  test("removing a response field", () => {
    expect(breaks({ response: z.object({ id: z.string(), size: z.number().optional() }) })).toEqual([
      "POST /api/things response 200.state: field removed",
    ])
  })

  test("making an optional request field required, or adding a required one", () => {
    expect(breaks(body({ note: z.string() }))).toEqual(["POST /api/things request.note: became required"])
    expect(breaks(body({ extra: z.string() }))).toEqual(["POST /api/things request.extra: became required"])
  })

  test("stricter requests, changed types and looser responses", () => {
    for (const change of [
      body({ name: z.string().min(3) }),
      body({ name: z.number() }),
      body({ mode: z.enum(["a"]).optional() }),
      response({ id: z.number() }),
      response({ id: z.string().nullable() }),
      response({ id: z.string().optional() }),
      response({ state: z.enum(["on"]) }),
      response({ state: z.string() }),
      { status: 201 },
      { response: undefined },
      { body: undefined },
    ])
      expect(breaks(change)).not.toEqual([])
  })

  test("parameters", () => {
    const query = { query: z.object({ limit: z.coerce.number().optional() }) }
    expect(breaks({}, query)).toEqual(["POST /api/things query limit: parameter removed"])
    expect(breaks({ query: z.object({ limit: z.coerce.number() }) }, query)).toEqual([
      "POST /api/things query limit: parameter became required",
    ])
    expect(breaks(query)).toEqual([])
  })

  test("needing a stronger scope", () => {
    const write = build({}, { security: { schemes: {}, of: () => [{ token: ["write"] }] } })
    expect(ApiCompatibility.breaking(build(), write)).toEqual(["POST /api/things: token no longer enough"])
    expect(ApiCompatibility.breaking(write, build())).toEqual([])
  })

  test("a field removed inside one variant of a union, and a removed variant", () => {
    const on = z.object({ type: z.literal("on"), at: z.string() })
    const off = z.object({ type: z.literal("off") })
    const stream = (...variants: [z.ZodObject, z.ZodObject]) => ({
      response: z.object({ event: z.discriminatedUnion("type", variants as never) }),
    })
    expect(breaks(stream(z.object({ type: z.literal("on") }), off), stream(on, off))).toEqual([
      "POST /api/things response 200.event.at: field removed",
    ])
    expect(breaks(stream(on, z.object({ type: z.literal("idle") })), stream(on, off))).toEqual([
      "POST /api/things response 200.event: the variant type=off removed",
    ])
  })

  test("adding optional inputs, response fields, enum values in responses, variants and routes is fine", () => {
    for (const change of [
      body({ extra: z.string().optional() }),
      body({ name: z.string().nullable() }),
      body({ mode: z.enum(["a", "b", "c"]).optional() }),
      response({ extra: z.string() }),
      response({ state: z.enum(["on", "off", "idle"]) }),
      response({ size: z.number() }),
    ])
      expect(breaks(change)).toEqual([])
    const more = ApiDocument.create({
      security,
      routes: { thing: { make: route, list: { ...route, method: "GET", body: undefined } } },
    })
    expect(ApiCompatibility.breaking(build(), more)).toEqual([])
  })
})

describe("removing a route", () => {
  const empty = ApiDocument.create({ security, routes: {} })
  const majorRaised = { ...empty, info: { ...empty.info, version: "2.0.0" } }
  const retiring = build({ deprecated: { since: "2026-01-15" } })
  const at = (day: string) => ({ now: new Date(day) })

  test("fails without deprecation, even with a new major version", () => {
    expect(ApiCompatibility.breaking(build(), majorRaised)).toEqual([
      "POST /api/things: removed without being deprecated first",
    ])
  })

  test("follows the rule six months after deprecation, with a new major version", () => {
    expect(ApiCompatibility.breaking(retiring, majorRaised, at("2026-07-14"))).toEqual([
      "POST /api/things: removed before 2026-07-15, 6 months after it was deprecated",
    ])
    expect(ApiCompatibility.breaking(retiring, empty, at("2026-07-15"))).toEqual([
      "POST /api/things: removed without raising the major version",
    ])
    expect(ApiCompatibility.breaking(retiring, majorRaised, at("2026-07-15"))).toEqual([])
  })

  test("a listed security fix may remove it sooner", () => {
    const securityRemovals = { "POST /api/things": "It leaks." }
    expect(ApiCompatibility.breaking(build(), majorRaised, { securityRemovals })).toEqual([])
  })

  test("the document marks a retiring route and the day", () => {
    expect((retiring.paths["/api/things"] as { post: object }).post).toMatchObject({
      deprecated: true,
      "x-deprecated-since": "2026-01-15",
    })
    expect(() => build({ deprecated: { since: "soon" } })).toThrow("YYYY-MM-DD")
  })
})
