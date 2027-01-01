import { expect, test } from "bun:test"

import { HttpFetch } from "../src/http-fetch"

test("refuses loopback unless the operator approved the host", async () => {
  let reached = 0
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      reached++
      return new Response("ok")
    },
  })
  try {
    const refused = HttpFetch.create()
    await expect(refused(`http://127.0.0.1:${server.port}/page`)).rejects.toThrow("refused")
    expect(reached).toBe(0)

    const approved = HttpFetch.create({ policy: () => ({ approvedInternalHosts: ["127.0.0.1"] }) })
    const response = await approved(`http://127.0.0.1:${server.port}/page`)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe("ok")
    expect(reached).toBe(1)

    const localhost = HttpFetch.create({ policy: () => ({ approvedInternalHosts: ["localhost"] }) })
    expect(await (await localhost(`http://localhost:${server.port}/page`)).text()).toBe("ok")
  } finally {
    server.stop(true)
  }
})

test("sends the method, headers and body and reads the streamed response", async () => {
  const seen: { method: string; authorization: string | null; body: unknown }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push({
        method: request.method,
        authorization: request.headers.get("authorization"),
        body: await request.json(),
      })
      return Response.json({ ok: true })
    },
  })
  try {
    const fetch = HttpFetch.create({ policy: () => ({ approvedInternalHosts: ["127.0.0.1"] }) })
    const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1 }),
    })
    expect(await response.json()).toEqual({ ok: true })
    expect(seen).toEqual([{ method: "POST", authorization: "Bearer token", body: { jsonrpc: "2.0", id: 1 } }])
  } finally {
    server.stop(true)
  }
})

test("returns redirects without following them and reads the current policy on each request", async () => {
  let targetHits = 0
  const target = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      targetHits++
      return new Response("secret")
    },
  })
  const front = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      return Response.redirect(`http://127.0.0.1:${target.port}/secret`, 302)
    },
  })
  try {
    let approved = ["127.0.0.1"]
    const fetch = HttpFetch.create({ policy: () => ({ approvedInternalHosts: approved }) })
    const response = await fetch(`http://127.0.0.1:${front.port}/start`)
    expect(response.status).toBe(302)
    const location = response.headers.get("location")!
    expect(location).toBe(`http://127.0.0.1:${target.port}/secret`)
    expect(targetHits).toBe(0)

    approved = []
    await expect(fetch(location)).rejects.toThrow("refused")
    expect(targetHits).toBe(0)
  } finally {
    front.stop(true)
    target.stop(true)
  }
})
