import { describe, expect, test } from "bun:test"

import { Http } from "../src/http"
import { call } from "./lib/project"

function serve(onCancel: () => void = () => undefined) {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      const path = url.pathname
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
      if (path === "/hop") return Response.redirect(`${url.origin}/page`, 302)
      if (path === "/away") return Response.redirect("http://forbidden.example/secret", 302)
      if (path === "/to-ip") return Response.redirect(`http://127.0.0.1:${url.port}/page`, 302)
      if (path === "/loop") return Response.redirect(`${url.origin}/loop`, 302)
      if (request.method !== "GET") return new Response("bad method", { status: 405 })
      return new Response("hello")
    },
  })
}

const approvedLoopback = () => ["127.0.0.1"]
const approvedLocalhost = () => ["localhost"]

describe("http_fetch", () => {
  test("fetches text with GET through an approved internal host", async () => {
    await using server = serve()
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback })
    const outcome = await call(tools, "http_fetch", { url: `${server.url}page` })
    expect(outcome).toEqual({ output: "hello", isError: false })
  })

  test("pins hostname requests through the validated lookup path", async () => {
    await using server = serve()
    const tools = Http.tools({ allowHosts: ["localhost"], approvedInternalHosts: approvedLocalhost })
    const outcome = await call(tools, "http_fetch", { url: `http://localhost:${server.port}/page` })
    expect(outcome).toEqual({ output: "hello", isError: false })
  })

  test("cuts the response to maxBytes and says so", async () => {
    await using server = serve()
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback, maxBytes: 10 })
    const outcome = await call(tools, "http_fetch", { url: `${server.url}big` })
    expect(outcome.output).toBe(`${"a".repeat(10)}\n[Cut: showing the first 10 bytes; the rest was not read]`)
  })

  test("stops reading an endless body at maxBytes and cancels it", async () => {
    const cancelled = Promise.withResolvers<void>()
    await using server = serve(() => cancelled.resolve())
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback, maxBytes: 100 })
    const outcome = await call(tools, "http_fetch", { url: `${server.url}endless` })
    expect(outcome.output).toBe(`${"x".repeat(100)}\n[Cut: showing the first 100 bytes; the rest was not read]`)
    await cancelled.promise
  }, 5000)

  test("never cuts a multi-byte character in half", async () => {
    await using server = serve()
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback, maxBytes: 2 })
    const outcome = await call(tools, "http_fetch", { url: `${server.url}accent` })
    expect(outcome.output).toBe("a\n[Cut: showing the first 1 bytes; the rest was not read]")
  })

  test("follows redirects, checking every hop against the allowlist and egress policy", async () => {
    await using server = serve()
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback })
    expect(await call(tools, "http_fetch", { url: `${server.url}hop` })).toEqual({
      output: "hello",
      isError: false,
    })
    const away = await call(tools, "http_fetch", { url: `${server.url}away` })
    expect(away).toMatchObject({ isError: true, output: expect.stringContaining("forbidden.example") })

    const perHop = Http.tools({
      allowHosts: ["localhost", "127.0.0.1"],
      approvedInternalHosts: approvedLocalhost,
    })
    const refused = await call(perHop, "http_fetch", { url: `http://localhost:${server.port}/to-ip` })
    expect(refused.isError).toBe(true)
    expect(refused.output).toContain("refused")
    expect(refused.output).toContain("127.0.0.1")

    const looped = await call(tools, "http_fetch", { url: `${server.url}loop` })
    expect(looped.isError).toBe(true)
    expect(looped.output).toContain("Too many redirects")
  })

  test("refuses loopback and metadata addresses unless the operator approved the host", async () => {
    await using server = serve()
    const loopback = await call(Http.tools(), "http_fetch", { url: `http://127.0.0.1:${server.port}/page` })
    expect(loopback).toMatchObject({ isError: true, output: expect.stringContaining("refused") })
    const metadata = await call(Http.tools(), "http_fetch", { url: "http://169.254.169.254/latest/meta-data" })
    expect(metadata.isError).toBe(true)
    const named = await call(Http.tools(), "http_fetch", { url: `${server.url}page` })
    expect(named.output).toContain("refused")
    // An author/agent allowlist does not approve internal addresses.
    const allowlisted = await call(
      Http.tools({ allowHosts: ["127.0.0.1"] }),
      "http_fetch",
      { url: `http://127.0.0.1:${server.port}/page` },
    )
    expect(allowlisted.isError).toBe(true)
    expect(allowlisted.output).toContain("refused")
    const approved = Http.tools({ approvedInternalHosts: approvedLoopback })
    expect((await call(approved, "http_fetch", { url: `http://127.0.0.1:${server.port}/page` })).output).toBe("hello")
  })

  test("a non-2xx response is a tool error with the status", async () => {
    await using server = serve()
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback })
    const outcome = await call(tools, "http_fetch", { url: `${server.url}missing` })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("404")
  })

  test("refuses other schemes and invalid URLs", async () => {
    const tools = Http.tools()
    expect((await call(tools, "http_fetch", { url: "file:///etc/passwd" })).output).toContain("Only http and https")
    expect((await call(tools, "http_fetch", { url: "ftp://example.com/x" })).isError).toBe(true)
    expect((await call(tools, "http_fetch", { url: "not a url" })).output).toContain("not a valid URL")
  })

  test("the host allowlist allows exact hosts and refuses other hosts", async () => {
    await using server = serve()
    const allowed = Http.tools({ allowHosts: ["localhost"], approvedInternalHosts: approvedLocalhost })
    expect((await call(allowed, "http_fetch", { url: `http://localhost:${server.port}/p` })).output).toBe("hello")

    const other = await call(
      Http.tools({ allowHosts: ["example.com"] }),
      "http_fetch",
      { url: `${server.url}p` },
    )
    expect(other.isError).toBe(true)
    expect(other.output).toContain("is not allowed")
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
    const tools = Http.tools({ allowHosts: ["127.0.0.1"], approvedInternalHosts: approvedLoopback })
    const outcome = await call(tools, "http_fetch", { url })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("failed")
  })
})
