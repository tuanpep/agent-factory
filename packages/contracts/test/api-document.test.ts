import { expect, test } from "bun:test"
import { z } from "zod"

import { Api } from "../src/api"
import { ApiDocument } from "../src/api-document"

const security: ApiDocument.Security = { schemes: {}, of: () => [] }
const route = { method: "GET", path: "/api/things", public: true, tag: "Things", summary: "List things" }
const build = (routes: Record<string, ApiDocument.Route>) => ApiDocument.create({ security, routes: { thing: routes } })

/** `METHOD path` of every operation in a document. */
const operations = (document: ReturnType<typeof ApiDocument.create>) =>
  Object.entries(document.paths)
    .flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`))
    .toSorted()

test("every public route is described, and no unmarked route appears", () => {
  const marked = Object.values(Api.routes as Record<string, Record<string, ApiDocument.Route>>)
    .flatMap((group) => Object.values(group))
    .filter((entry) => entry.public)
    .map((entry) => `${entry.method} ${entry.path.replace(/:(\w+)/g, "{$1}")}`)
    .toSorted()
  expect(operations(ApiDocument.create({ security }))).toEqual(marked)
  expect(operations(build({ list: route, hidden: { method: "POST", path: "/api/hidden", summary: "No" } }))).toEqual([
    "GET /api/things",
  ])
})

test("the document is the same every time, whatever order the routes are in", () => {
  const reversed = Object.fromEntries(
    Object.entries(Api.routes)
      .toReversed()
      .map(([domain, group]) => [domain, Object.fromEntries(Object.entries(group).toReversed())]),
  )
  expect(JSON.stringify(ApiDocument.create({ security, routes: reversed }))).toBe(
    JSON.stringify(ApiDocument.create({ security })),
  )
})

test("a shared shape keeps every field, its ID included", () => {
  const { schemas } = ApiDocument.create({ security }).components
  expect(Object.keys((schemas.Run as { properties: object }).properties)).toContain("id")
  expect((schemas.Run as { required: string[] }).required).toContain("id")
})

test("a public route without a summary fails", () => {
  expect(() => build({ list: { ...route, summary: undefined } })).toThrow("thing.list' needs a summary")
})

test("a public route with a schema that cannot be described fails", () => {
  for (const schema of [z.date(), z.string().transform((value) => value.length), z.custom<string>()])
    expect(() => build({ list: { ...route, response: z.object({ value: schema }) } })).toThrow(
      "'thing.list' has a schema that cannot be described",
    )
})

test("responses allow unknown fields and requests keep their own shape of a shared one", () => {
  const document = ApiDocument.create({ security })
  expect(JSON.stringify(document)).not.toContain('"additionalProperties":false')
  expect(JSON.stringify(document)).not.toContain("#/$defs/")
  for (const [, name] of JSON.stringify(document).matchAll(/"#\/components\/schemas\/([^"]+)"/g))
    expect(Object.keys(document.components.schemas)).toContain(name!)
})
