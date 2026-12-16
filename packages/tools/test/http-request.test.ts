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
        if (requests === 1) {
          await Bun.sleep(80)
          return new Response("late")
        }
        return new Response("ok")
      },
    })
    try {
      const response = await HttpRequest.send({
        url: new URL(`http://127.0.0.1:${server.port}/retry`),
        method: "GET",
        policy: { approvedInternalHosts: ["127.0.0.1"] },
        timeoutMs: 30,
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
})
