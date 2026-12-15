import { describe, expect, test } from "bun:test"

import { Http } from "../src/http"
import { call } from "./lib/project"

function serve(onCancel: () => void = () => undefined) {
  return Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/missing") return new Response("nope", { status: 404 })
      if (path === "/big") return new Response("a".repeat(100))
      if (path === "/endless")
        return new Response(
          new ReadableStream({
            pull: (controller) => controller.enqueue(new TextEncoder().encode("x".repeat(64 * 1024))),
            cancel: onCancel,
          }),
        )
      if (path === "/accent") return new Response("aé")
      if (path === "/hop") return Response.redirect(`${new URL(request.url).origin}/page`, 302)
      if (path === "/away") return Response.redirect("http://forbidden.example/secret", 302)
      if (request.method !== "GET") return new Response("bad method", { status: 405 })
      return new Response("hello")
    },
  })
}

const allowHosts = ["localhost"]

describe("http_fetch", () => {
  test("fetches text with GET", async () => {
    await using server = serve()
    const outcome = await call(Http.tools({ allowHosts }), "http_fetch", { url: `${server.url}page` })
    expect(outcome).toEqual({ output: "hello", isError: false })
  })

  test("cuts the response to maxBytes and says so", async () => {
    await using server = serve()
    const outcome = await call(Http.tools({ allowHosts, maxBytes: 10 }), "http_fetch", { url: `${server.url}big` })
    expect(outcome.output).toBe(`${"a".repeat(10)}\n[Cut: showing the first 10 bytes; the rest was not read]`)
  })

  test("stops reading an endless body at maxBytes and cancels it", async () => {
    const cancelled = Promise.withResolvers<void>()
    await using server = serve(() => cancelled.resolve())
    const outcome = await call(Http.tools({ allowHosts, maxBytes: 100 }), "http_fetch", { url: `${server.url}endless` })
    expect(outcome.output).toBe(`${"x".repeat(100)}\n[Cut: showing the first 100 bytes; the rest was not read]`)
    await cancelled.promise
  }, 5000)

  test("never cuts a multi-byte character in half", async () => {
    await using server = serve()
    const outcome = await call(Http.tools({ allowHosts, maxBytes: 2 }), "http_fetch", { url: `${server.url}accent` })
    expect(outcome.output).toBe("a\n[Cut: showing the first 1 bytes; the rest was not read]")
  })

  test("follows redirects, checking every hop against the allowlist", async () => {
    await using server = serve()
    expect(await call(Http.tools({ allowHosts }), "http_fetch", { url: `${server.url}hop` })).toEqual({
      output: "hello",
      isError: false,
    })
    const away = await call(Http.tools({ allowHosts }), "http_fetch", { url: `${server.url}away` })
    expect(away).toMatchObject({ isError: true, output: expect.stringContaining("forbidden.example") })
  })

  test("refuses loopback and metadata addresses unless the host is allowed", async () => {
    await using server = serve()
    const loopback = await call(Http.tools(), "http_fetch", { url: `http://127.0.0.1:${server.port}/page` })
    expect(loopback).toMatchObject({ isError: true, output: expect.stringContaining("refused") })
    const metadata = await call(Http.tools(), "http_fetch", { url: "http://169.254.169.254/latest/meta-data" })
    expect(metadata.isError).toBe(true)
    const named = await call(Http.tools(), "http_fetch", { url: `${server.url}page` })
    expect(named.output).toContain("refused")
    const allowed = Http.tools({ allowHosts: ["127.0.0.1"] })
    expect((await call(allowed, "http_fetch", { url: `http://127.0.0.1:${server.port}/page` })).output).toBe("hello")
  })

  test("refuses a redirect from a public host to a private address", async () => {
    const seen: string[] = []
    const fake = Object.assign(
      async (input: URL | string | Request) => (
        seen.push(String(input)),
        Response.redirect("http://169.254.169.254/latest/meta-data", 302)
      ),
      { preconnect: fetch.preconnect },
    )
    const outcome = await call(Http.tools({ fetch: fake }), "http_fetch", { url: "http://8.8.8.8/start" })
    expect(outcome).toMatchObject({ isError: true, output: expect.stringContaining("refused") })
    expect(seen).toEqual(["http://8.8.8.8/start"])
  })

  test("a non-2xx response is a tool error with the status", async () => {
    await using server = serve()
    const outcome = await call(Http.tools({ allowHosts }), "http_fetch", { url: `${server.url}missing` })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("404")
  })

  test("refuses other schemes and invalid URLs", async () => {
    const tools = Http.tools()
    expect((await call(tools, "http_fetch", { url: "file:///etc/passwd" })).output).toContain("Only http and https")
    expect((await call(tools, "http_fetch", { url: "ftp://example.com/x" })).isError).toBe(true)
    expect((await call(tools, "http_fetch", { url: "not a url" })).output).toContain("not a valid URL")
  })

  test("the host allowlist allows exact hosts and wildcard subdomains", async () => {
    await using server = serve()
    const allowed = Http.tools({ allowHosts: ["localhost"] })
    expect((await call(allowed, "http_fetch", { url: `http://localhost:${server.port}/p` })).output).toBe("hello")

    const other = await call(Http.tools({ allowHosts: ["example.com"] }), "http_fetch", { url: `${server.url}p` })
    expect(other.isError).toBe(true)
    expect(other.output).toContain("is not allowed")

    const seen: string[] = []
    const fake = Object.assign(
      async (input: URL | string | Request) => (seen.push(String(input)), new Response("ok")),
      {
        preconnect: fetch.preconnect,
      },
    )
    const wild = Http.tools({ allowHosts: ["*.example.com"], fetch: fake })
    expect((await call(wild, "http_fetch", { url: "https://api.example.com/x" })).output).toBe("ok")
    expect((await call(wild, "http_fetch", { url: "https://example.com/x" })).isError).toBe(true)
    expect((await call(wild, "http_fetch", { url: "https://evilexample.com/x" })).isError).toBe(true)
    expect(seen).toEqual(["https://api.example.com/x"])
  })

  test("declares host resources, readOnly and a timeout", () => {
    const [tool] = Http.tools()
    expect(tool!.readOnly).toBe(true)
    expect(tool!.timeoutMs).toBe(15_000)
    expect(tool!.resources?.({ url: "https://api.example.com/x?y=1" })).toEqual(["api.example.com"])
  })

  test("a connection failure becomes a tool error", async () => {
    const server = serve()
    const url = `${server.url}page`
    await server.stop(true)
    const outcome = await call(Http.tools({ allowHosts }), "http_fetch", { url })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("failed")
  })
})
