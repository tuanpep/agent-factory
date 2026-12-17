import { expect, test } from "bun:test"

import { Shutdown } from "../src/shutdown"

test("shutdown stops accepting connections, waits for in-flight work, then closes stores", async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch() {
      started.resolve()
      await release.promise
      return new Response("ok")
    },
  })
  const pending = fetch(`${server.url.origin}/`).then((response) => response.text())
  await started.promise
  let closed = false
  const stopping = Shutdown.stop({
    server,
    close: async () => {
      closed = true
    },
    graceMs: 1000,
  })
  await Bun.sleep(20)
  expect(closed).toBe(false)
  release.resolve()
  expect(await pending).toBe("ok")
  expect(await stopping).toBe("drained")
  expect(closed).toBe(true)
})

test("shutdown force-closes a stuck request after the grace deadline and still closes stores", async () => {
  const started = Promise.withResolvers<void>()
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      started.resolve()
      return new Promise<Response>(() => {})
    },
  })
  const pending = fetch(`${server.url.origin}/`).catch((cause: unknown) => cause)
  await started.promise
  let closed = false
  const outcome = await Shutdown.stop({
    server,
    close: async () => {
      closed = true
    },
    graceMs: 50,
  })
  expect(outcome).toBe("forced")
  expect(closed).toBe(true)
  await pending
})
