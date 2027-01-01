import { describe, expect, test } from "bun:test"

import { Tool } from "@xone/agent/tool"

import { HttpRequest } from "../src/http-request"

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise
  } catch (cause) {
    if (cause instanceof HttpRequest.Failure) return cause
    throw cause
  }
  throw new Error("Expected the request to fail")
}

describe("HttpRequest.send", () => {
  test("uses a fresh per-attempt timeout and retries until success", async () => {
    let requests = 0
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch() {
        requests++
        // The first attempt never answers, so only its own timeout ends it.
        if (requests === 1) return new Promise<Response>(() => {})
        return new Response("ok")
      },
    })
    try {
      const response = await HttpRequest.send({
        url: new URL(`http://127.0.0.1:${server.port}/retry`),
        method: "GET",
        policy: { approvedInternalHosts: ["127.0.0.1"] },
        // The retry must connect and answer within this too, which takes well over 30 ms on a loaded machine.
        timeoutMs: 1_000,
        maxBytes: 100,
        maxRedirects: 0,
        retries: 1,
      })
      expect(response.body).toBe("ok")
      expect(requests).toBe(2)
    } finally {
      server.stop(true)
    }
  })

  test("distinguishes timeout from caller cancellation and never retries cancellation", async () => {
    let requests = 0
    let notify: (() => void) | undefined
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch() {
        requests++
        notify?.()
        await Bun.sleep(120)
        return new Response("late")
      },
    })
    try {
      const timedOut = await failureOf(
        HttpRequest.send({
          url: new URL(`http://127.0.0.1:${server.port}/slow`),
          method: "GET",
          policy: { approvedInternalHosts: ["127.0.0.1"] },
          timeoutMs: 20,
          maxBytes: 100,
          maxRedirects: 0,
        }),
      )
      expect(timedOut.kind).toBe("timeout")
      expect(timedOut.message).toContain("timed out")
      expect(timedOut.message).not.toContain("cancelled")

      requests = 0
      const cancelStarted = Promise.withResolvers<void>()
      notify = () => cancelStarted.resolve()
      const controller = new AbortController()
      const cancelledPromise = failureOf(
        HttpRequest.send({
          url: new URL(`http://127.0.0.1:${server.port}/slow`),
          method: "GET",
          policy: { approvedInternalHosts: ["127.0.0.1"] },
          signal: controller.signal,
          timeoutMs: 1000,
          maxBytes: 100,
          maxRedirects: 0,
          retries: 3,
        }),
      )
      await cancelStarted.promise
      controller.abort()
      const cancelled = await cancelledPromise
      expect(cancelled.kind).toBe("cancelled")
      expect(cancelled.message).toContain("cancelled")
      expect(cancelled.message).not.toContain("timed out")
      expect(requests).toBe(1)
    } finally {
      server.stop(true)
    }
  })

  test("does not retry validation, egress or non-transient HTTP refusals", async () => {
    let checks = 0
    const validation = await failureOf(
      HttpRequest.send({
        url: new URL("https://8.8.8.8/start"),
        method: "GET",
        timeoutMs: 1000,
        maxBytes: 100,
        maxRedirects: 0,
        retries: 3,
        checkHop: () => {
          checks++
          throw new Tool.Error("origin refused")
        },
      }),
    )
    expect(validation.kind).toBe("validation")
    expect(checks).toBe(1)

    const egress = await failureOf(
      HttpRequest.send({
        url: new URL("http://127.0.0.1:1/refused"),
        method: "GET",
        timeoutMs: 1000,
        maxBytes: 100,
        maxRedirects: 0,
        retries: 3,
      }),
    )
    expect(egress.kind).toBe("egress")

    let requests = 0
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        requests++
        return new Response("no", { status: 400 })
      },
    })
    try {
      const status = await failureOf(
        HttpRequest.send({
          url: new URL(`http://127.0.0.1:${server.port}/bad`),
          method: "GET",
          policy: { approvedInternalHosts: ["127.0.0.1"] },
          timeoutMs: 1000,
          maxBytes: 100,
          maxRedirects: 0,
          retries: 3,
        }),
      )
      expect(status.kind).toBe("http")
      expect(status.status).toBe(400)
      expect(requests).toBe(1)
    } finally {
      server.stop(true)
    }
  })

  test("retries transient 5xx responses for GET only", async () => {
    let requests = 0
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        requests++
        return requests < 2 ? new Response("later", { status: 503 }) : new Response("ok")
      },
    })
    try {
      const response = await HttpRequest.send({
        url: new URL(`http://127.0.0.1:${server.port}/flaky`),
        method: "GET",
        policy: { approvedInternalHosts: ["127.0.0.1"] },
        timeoutMs: 1000,
        maxBytes: 100,
        maxRedirects: 0,
        retries: 1,
      })
      expect(response.body).toBe("ok")
      expect(requests).toBe(2)

      let posts = 0
      const postServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
          posts++
          return new Response("later", { status: 503 })
        },
      })
      try {
        const failed = await failureOf(
          HttpRequest.send({
            url: new URL(`http://127.0.0.1:${postServer.port}/write`),
            method: "POST",
            policy: { approvedInternalHosts: ["127.0.0.1"] },
            timeoutMs: 1000,
            maxBytes: 100,
            maxRedirects: 0,
            retries: 3,
          }),
        )
        expect(failed.kind).toBe("http")
        expect(failed.status).toBe(503)
        expect(posts).toBe(1)
      } finally {
        postServer.stop(true)
      }
    } finally {
      server.stop(true)
    }
  })

  test("injects bound auth headers and query values only on matching host and scheme", async () => {
    const seen: { url: string; headers: Record<string, string> }[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        seen.push({ url: request.url, headers: Object.fromEntries(request.headers) })
        return new Response("ok")
      },
    })
    try {
      const port = server.port ?? 0
      const host = `127.0.0.1:${port}`
      await HttpRequest.send({
        url: new URL(`http://${host}/orders`),
        method: "GET",
        policy: { approvedInternalHosts: ["127.0.0.1"] },
        timeoutMs: 1000,
        maxBytes: 100,
        maxRedirects: 0,
        auth: [
          { hosts: [host], scheme: "http", in: "header", name: "X-Api-Key", value: "header-key" },
          { hosts: [host], scheme: "http", in: "header", name: "Authorization", value: "Bearer token" },
          { hosts: [host], scheme: "http", in: "query", name: "api_key", value: "query-key" },
          { hosts: [host], scheme: "https", in: "header", name: "X-Wrong-Scheme", value: "no" },
          { hosts: [`127.0.0.1:${port + 1}`], scheme: "http", in: "header", name: "X-Wrong-Host", value: "no" },
          { hosts: ["127.0.0.1"], scheme: "http", in: "header", name: "X-Wrong-Port", value: "no" },
        ],
      })
      expect(seen[0]?.url).toBe(`http://${host}/orders?api_key=query-key`)
      expect(seen[0]?.headers["x-api-key"]).toBe("header-key")
      expect(seen[0]?.headers.authorization).toBe("Bearer token")
      expect(seen[0]?.headers["x-wrong-scheme"]).toBeUndefined()
      expect(seen[0]?.headers["x-wrong-host"]).toBeUndefined()
      expect(seen[0]?.headers["x-wrong-port"]).toBeUndefined()
    } finally {
      server.stop(true)
    }
  })

  test("keeps bound auth on same-origin redirects and does not copy it to another origin", async () => {
    const seenA: { url: string; auth: string | null }[] = []
    const seenB: { url: string; auth: string | null }[] = []
    const serverB = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        seenB.push({ url: request.url, auth: request.headers.get("authorization") })
        return new Response("ok")
      },
    })
    const serverA = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url)
        seenA.push({ url: request.url, auth: request.headers.get("authorization") })
        if (url.pathname === "/hop") return Response.redirect(new URL("/next", url).toString(), 302)
        if (url.pathname === "/start") return Response.redirect(`http://127.0.0.1:${serverB.port}/next`, 302)
        return new Response("ok")
      },
    })
    try {
      const host = `127.0.0.1:${serverA.port}`
      const auth = [
        { hosts: [host], scheme: "http" as const, in: "header" as const, name: "Authorization", value: "Bearer token" },
        { hosts: [host], scheme: "http" as const, in: "query" as const, name: "api_key", value: "query-key" },
      ]
      const base = {
        method: "GET",
        policy: { approvedInternalHosts: ["127.0.0.1"] },
        timeoutMs: 1000,
        maxBytes: 100,
        maxRedirects: 2,
        auth,
      }
      await HttpRequest.send({ ...base, url: new URL(`http://${host}/hop`) })
      expect(seenA).toHaveLength(2)
      expect(seenA.every((entry) => entry.auth === "Bearer token")).toBe(true)
      expect(seenA.every((entry) => new URL(entry.url).searchParams.get("api_key") === "query-key")).toBe(true)

      seenA.length = 0
      await HttpRequest.send({ ...base, url: new URL(`http://${host}/start`) })
      expect(seenA).toHaveLength(1)
      expect(seenA[0]?.auth).toBe("Bearer token")
      expect(seenB).toHaveLength(1)
      expect(seenB[0]?.auth).toBeNull()
      expect(new URL(seenB[0]!.url).searchParams.get("api_key")).toBeNull()
    } finally {
      serverA.stop(true)
      serverB.stop(true)
    }
  })

  test("redacts bound auth values from transport failure messages", async () => {
    const secret = "query key+secret/="
    const failure = await failureOf(
      HttpRequest.send({
        url: new URL("https://8.8.8.8/start"),
        method: "GET",
        timeoutMs: 1000,
        maxBytes: 100,
        maxRedirects: 0,
        auth: [{ hosts: ["8.8.8.8"], scheme: "https", in: "query", name: "api_key", value: secret }],
        checkHop: () => {
          throw new Tool.Error(`refused ${secret} and ${encodeURIComponent(secret)}`)
        },
      }),
    )
    expect(failure.kind).toBe("validation")
    expect(failure.message).toContain("***")
    expect(failure.message).not.toContain(secret)
    expect(failure.message).not.toContain(encodeURIComponent(secret))
  })
})
