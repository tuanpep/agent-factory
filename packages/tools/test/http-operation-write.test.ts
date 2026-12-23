/** AGE-13: what an HTTP operation may say about a write, against a real local service that counts them. */
import { afterAll, describe, expect, test } from "bun:test"

import { Tool } from "@xone/agent/tool"
import { Toolbox } from "@xone/contracts/toolbox"

import { HttpOperation } from "../src/http-operation"

const tickets: { id: string; key: string | null; link: string }[] = []
let hits = 0
const hung = Promise.withResolvers<void>()
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url)
    const status = /^\/status\/(\d+)$/.exec(url.pathname)?.[1]
    if (status) return new Response("no", { status: Number(status) })
    if (url.pathname === "/flaky") return new Response("no", { status: ++hits === 1 ? 503 : 400 })
    if (url.pathname === "/broken") return new Response("no", { status: (hits++, 503) })
    if (url.pathname === "/moved") return new Response(null, { status: 303, headers: { location: "/status/404" } })
    if (url.pathname === "/hang") await hung.promise
    if (request.method === "POST") {
      const id = `T-${tickets.length + 1}`
      tickets.push({ id, key: request.headers.get("idempotency-key"), link: `https://tickets.example.test/${id}` })
      return Response.json({ id })
    }
    // Ignores the filter on purpose: only a matching key may count.
    return Response.json({ items: tickets })
  },
})
afterAll(() => {
  hung.resolve()
  server.stop(true)
})

function compile(operation: object, limits: object = {}, baseUrl = `http://127.0.0.1:${server.port}`) {
  const source = Toolbox.ApiSource.parse({
    type: "api",
    id: "t",
    name: "Tickets",
    baseUrl,
    limits: { timeoutMs: 300, retries: 0, rateLimitPerMinute: 0, ...limits },
    operations: [{ name: "go", description: "Go.", method: "POST", risk: "write", path: "/tickets", ...operation }],
  })
  const tool = HttpOperation.tools({
    prefix: "t",
    source,
    resolveSecret: () => "",
    approvedInternalHosts: ["127.0.0.1"],
  })[0]!
  return { tool, source }
}

async function send(operation: object, limits?: object, baseUrl?: string) {
  const { tool } = compile(operation, limits, baseUrl)
  const registry = Tool.registry([tool])
  const prepared = registry.prepare(tool.name, "{}")
  if ("error" in prepared) throw new Error(prepared.error)
  return registry.execute(prepared, { runID: "run_1", callID: "call_1", step: 1, idempotencyKey: "eff_1" })
}

describe("failure and unknown", () => {
  test.each([400, 401, 403, 404, 422, 429])("a %d answer is a refusal", async (status) => {
    const outcome = await send({ path: `/status/${status}` })
    expect(outcome.isError).toBe(true)
    expect(outcome.unknown).toBeUndefined()
  })

  test.each([408, 409, 500, 502, 503, 504])("a %d answer leaves the outcome open", async (status) => {
    expect(await send({ path: `/status/${status}` })).toMatchObject({ isError: true, unknown: true })
  })

  test("a lost response and a redirect that then fails leave the outcome open", async () => {
    expect(await send({ path: "/hang" })).toMatchObject({ isError: true, unknown: true })
    expect(await send({ path: "/moved" }, { maxRedirects: 2 })).toMatchObject({ isError: true, unknown: true })
    expect(await send({ path: "/moved" }, { maxRedirects: 0 })).toMatchObject({ isError: true, unknown: true })
  })

  test("a request that could not be sent is a failure", async () => {
    const closed = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
    const url = `http://127.0.0.1:${closed.port}`
    await closed.stop(true)
    // Some loopback stacks reset the first connection to a port that just closed, and refuse only later ones.
    await fetch(url).catch(() => undefined)
    // A refusal can be slow on a loaded machine, and a timeout would rightly leave the outcome open.
    const outcome = await send({}, { timeoutMs: 10_000 }, url)
    expect(outcome.isError).toBe(true)
    expect(outcome.unknown).toBeUndefined()
  }, 15_000)

  test("a refusal after a retried attempt that may have applied stays open", async () => {
    hits = 0
    expect(await send({ path: "/flaky", idempotent: true }, { retries: 1 })).toMatchObject({ unknown: true })
    expect(hits).toBe(2)
  })

  test("a GET that writes is never retried", async () => {
    hits = 0
    await send({ method: "GET", path: "/broken" }, { retries: 2 })
    expect(hits).toBe(1)
  })
})

describe("lookup", () => {
  const lookup = {
    path: "/tickets",
    query: { key: "{idempotencyKey}" },
    items: "items",
    match: "key",
    reference: "id",
    url: "link",
  }

  test("answers only with a record that carries the key", async () => {
    tickets.length = 0
    const { tool } = compile({ lookup })
    expect(await tool.lookup!("eff_1", { runID: "run_1" })).toBeUndefined()

    await send({})
    expect(await tool.lookup!("eff_1", { runID: "run_1" })).toEqual({
      reference: "T-1",
      url: "https://tickets.example.test/T-1",
    })
    // The service answers any query with every ticket; another key finds nothing.
    expect(await tool.lookup!("eff_2", { runID: "run_1" })).toBeUndefined()
  })

  test("is checked with the toolbox: a write operation and a key placeholder", () => {
    const errors = (operation: object) =>
      HttpOperation.validateSpec(
        Toolbox.Spec.parse({ name: "t", prefix: "t", sources: [compile(operation).source] }),
      ).map((error) => error.message)

    expect(errors({ lookup })).toEqual([])
    expect(errors({ lookup: { ...lookup, query: {} } })).toEqual([expect.stringContaining("{idempotencyKey}")])
    expect(errors({ lookup: { ...lookup, path: "/a/../b" } })).not.toEqual([])
    expect(errors({ method: "GET", risk: "read", lookup })).toEqual([expect.stringContaining("write")])
  })
})
