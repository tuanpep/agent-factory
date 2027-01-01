import { describe, expect, test } from "bun:test"

import { HttpRequest } from "@xone/tools/http-request"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { Push } from "../src/push"
import { PushStore } from "../src/push-store"
import { PostgresPushStore } from "../src/push-store/postgres"
import { RateLimit } from "../src/rate-limit"
import { SecretBox } from "../src/secret-box"

if (!url) console.log("Skipping the PostgreSQL push delivery tests: XONE_TEST_DATABASE_URL is not set")

const box = await SecretBox.create({
  active: "k1",
  keys: { k1: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64") },
})

/** Storage that outlives a server: `open` is what each server, or the same one after a restart, connects with. */
const adapters = {
  memory: async () => {
    const store = PushStore.memory()
    return { open: async () => store, [Symbol.asyncDispose]: async () => {} }
  },
  postgres: async () => {
    const database = await tmpDatabase()
    const opened: PushStore.Store[] = []
    return {
      open: async () => {
        const store = await PostgresPushStore.open(database.url)
        opened.push(store)
        return store
      },
      [Symbol.asyncDispose]: async () => {
        await Promise.all(opened.map((store) => store.close()))
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

/** A local receiver that records what it is sent and answers as told. */
function receiver() {
  const received: { path: string; headers: Record<string, string>; body: Push.StreamResponse }[] = []
  const answer = { status: 200, hang: false, location: "" }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      received.push({
        path: new URL(request.url).pathname,
        headers: Object.fromEntries(request.headers),
        body: (await request.json()) as Push.StreamResponse,
      })
      if (answer.hang) await Bun.sleep(500)
      return new Response("", {
        status: answer.status,
        ...(answer.location ? { headers: { location: answer.location } } : {}),
      })
    },
  })
  return {
    received,
    answer,
    url: (path = "/hook", host = "127.0.0.1") => `https://${host}:${server.port}${path}`,
    [Symbol.dispose]: () => void server.stop(true),
  }
}

/** The receiver has no certificate, so the real transport reaches it over plain HTTP; every check still runs. */
const transport = (input: HttpRequest.RequestInput) => {
  const plain = new URL(input.url)
  plain.protocol = "http:"
  return HttpRequest.send({ ...input, url: plain })
}

/** A clock the test moves. */
function clock() {
  const state = { time: Date.UTC(2030, 0, 1) }
  return { now: () => state.time, pass: (ms: number) => void (state.time += ms) }
}

const approved = () => ({ approvedInternalHosts: ["127.0.0.1", "localhost"] })

const service = (store: PushStore.Store, time: ReturnType<typeof clock>, options: Partial<Push.Options> = {}) =>
  Push.create({ store, box, rateLimit: RateLimit.memory(), policy: approved, transport, now: time.now, ...options })

const completed = (taskID: string): Push.Update => ({
  taskID,
  contextID: "session_a",
  timestamp: "2030-01-01T00:00:00.000Z",
  state: "completed",
})

const waiting = (taskID: string, messageID: string): Push.Update => ({
  taskID,
  contextID: "session_a",
  timestamp: "2030-01-01T00:00:00.000Z",
  state: "waiting",
  message: { messageID, text: "Which one?" },
})

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`push delivery (${name})`, () => {
    test("sends a StreamResponse with the caller's headers and never reads the secrets back", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const store = await made.open()
      const push = service(store, time)
      const view = await push.create("run_a", {
        url: hook.url(),
        token: "caller-token",
        authentication: { scheme: "Bearer", credentials: "caller-credentials" },
      })
      for (const read of [view, await push.get("run_a", view.id), await push.list("run_a")]) {
        expect(JSON.stringify(read)).not.toContain("caller-token")
        expect(JSON.stringify(read)).not.toContain("caller-credentials")
      }
      expect(view.authentication).toEqual({ scheme: "Bearer" })
      expect(JSON.stringify(await store.configs("run_a"))).not.toContain("caller-")

      await push.notify(waiting("run_a", "wat_1"))
      await push.tick()
      expect(hook.received[0]!.headers).toMatchObject({
        "content-type": "application/a2a+json",
        authorization: "Bearer caller-credentials",
        "x-a2a-notification-token": "caller-token",
      })
      expect(hook.received[0]!.body).toEqual({
        statusUpdate: {
          taskId: "run_a",
          contextId: "session_a",
          status: {
            state: "TASK_STATE_INPUT_REQUIRED",
            timestamp: "2030-01-01T00:00:00.000Z",
            message: {
              messageId: "wat_1",
              contextId: "session_a",
              taskId: "run_a",
              role: "ROLE_AGENT",
              parts: [{ text: "Which one?", mediaType: "text/plain" }],
            },
          },
        },
      })
      // Told once however often it is reported, and the setting goes once the end is delivered.
      await push.notify(waiting("run_a", "wat_1"))
      await push.tick()
      expect(hook.received.length).toBe(1)
      expect(await push.watched()).toEqual(["run_a"])
      await push.notify(completed("run_a"))
      await push.tick()
      expect(hook.received.map((entry) => entry.body.statusUpdate.status.state)).toEqual([
        "TASK_STATE_INPUT_REQUIRED",
        "TASK_STATE_COMPLETED",
      ])
      expect(await push.list("run_a")).toEqual([])
      await push.notify(completed("run_a"))
      await push.tick()
      expect(hook.received.length).toBe(2)
    })

    test("a receiver that fails and recovers gets the update, after growing delays", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const store = await made.open()
      const push = service(store, time)
      await push.create("run_a", { url: hook.url() })
      await push.notify(completed("run_a"))
      hook.answer.status = 500
      await push.tick()
      time.pass(Push.retryDelayMs(1) - 1)
      await push.tick()
      expect(hook.received.length).toBe(1)
      time.pass(1)
      await push.tick()
      expect(hook.received.length).toBe(2)
      expect((await store.deliveries("run_a"))[0]).toMatchObject({ attempts: 2, error: "http 500" })
      expect(Push.retryDelayMs(2)).toBeGreaterThan(Push.retryDelayMs(1))

      hook.answer.status = 204
      time.pass(Push.retryDelayMs(2))
      await push.tick()
      expect(hook.received.length).toBe(3)
      expect(hook.received[2]!.body.statusUpdate.status.state).toBe("TASK_STATE_COMPLETED")
      expect(await push.list("run_a")).toEqual([])
    })

    test("a receiver that always fails is given up, and nothing else waits for it", async () => {
      await using made = await make()
      using broken = receiver()
      using healthy = receiver()
      broken.answer.status = 503
      const time = clock()
      const store = await made.open()
      const push = service(store, time)
      await push.create("run_a", { url: broken.url() })
      await push.create("run_b", { url: healthy.url() })
      await push.notify(completed("run_a"))
      await push.notify(completed("run_b"))
      for (let attempt = 1; attempt <= Push.MAX_ATTEMPTS; attempt++) {
        await push.tick()
        time.pass(Push.retryDelayMs(attempt))
      }
      await push.tick()
      expect(broken.received.length).toBe(Push.MAX_ATTEMPTS)
      expect(healthy.received.length).toBe(1)
      expect(await push.list("run_a")).toEqual([])
      expect(await store.due(new Date(time.now() + 86_400_000).toISOString(), 10)).toEqual([])
    })

    test("loses nothing when the server restarts between enqueue and delivery", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const before = service(await made.open(), time)
      await before.create("run_a", { url: hook.url(), token: "kept" })
      await before.notify(completed("run_a"))
      await before.close()
      await before.tick()
      expect(hook.received.length).toBe(0)

      await service(await made.open(), time).tick()
      expect(hook.received.length).toBe(1)
      expect(hook.received[0]!.headers["x-a2a-notification-token"]).toBe("kept")
    })

    test("a delivery claimed by a server that died is sent again once the claim ends", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const store = await made.open()
      const push = service(store, time)
      await push.create("run_a", { url: hook.url() })
      await push.notify(completed("run_a"))
      const [due] = await store.due(new Date(time.now()).toISOString(), 1)
      await store.saveDelivery({ ...due!, attempts: 1, nextAt: new Date(time.now() + Push.CLAIM_MS).toISOString() })
      await push.tick()
      expect(hook.received.length).toBe(0)
      time.pass(Push.CLAIM_MS)
      await push.tick()
      expect(hook.received.length).toBe(1)
    })

    test("two servers do not deliver the same notification", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const workers = [service(await made.open(), time), service(await made.open(), time)]
      const tasks = Array.from({ length: 12 }, (_, index) => `run_${index}`)
      for (const task of tasks) {
        await workers[0]!.create(task, { url: hook.url(`/${task}`) })
        await workers[0]!.notify(completed(task))
      }
      await Promise.all(workers.map((worker) => worker.tick()))
      expect(hook.received.map((entry) => entry.path).toSorted()).toEqual(tasks.map((task) => `/${task}`).toSorted())
    })

    test("refuses an address that is not public https when it is saved", async () => {
      await using made = await make()
      const push = service(await made.open(), clock(), { policy: undefined })
      for (const address of [
        "http://93.184.215.14/hook",
        "https://user:pass@93.184.215.14/hook",
        "https://127.0.0.1/hook",
        "https://10.0.0.5/hook",
        "https://[::1]/hook",
        "https://localhost/hook",
        "not an address",
      ])
        await expect(push.create("run_a", { url: address })).rejects.toThrow(Push.RefusedError)
      await expect(push.create("run_a", { url: "https://93.184.215.14/", token: "line\r\nbreak" })).rejects.toThrow(
        Push.RefusedError,
      )
      expect(await push.list("run_a")).toEqual([])
    })

    test("refuses at delivery a host that resolves to a private range", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const store = await made.open()
      await service(store, time).create("run_a", { url: hook.url("/hook", "localhost") })
      const push = service(store, time, { policy: undefined })
      await push.notify(completed("run_a"))
      await push.tick()
      expect(hook.received.length).toBe(0)
      expect((await store.deliveries("run_a"))[0]).toMatchObject({ state: "pending", error: "egress" })
    })

    test("follows no redirect and gives up on a slow answer", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const store = await made.open()
      const push = service(store, time, { timeoutMs: 100 })
      await push.create("run_a", { url: hook.url() })
      await push.notify(completed("run_a"))
      hook.answer.status = 307
      hook.answer.location = "/elsewhere"
      await push.tick()
      expect(hook.received.map((entry) => entry.path)).toEqual(["/hook"])
      expect((await store.deliveries("run_a"))[0]?.error).toBe("redirect")

      hook.answer.status = 200
      hook.answer.location = ""
      hook.answer.hang = true
      time.pass(Push.retryDelayMs(1))
      await push.tick()
      expect((await store.deliveries("run_a"))[0]).toMatchObject({ state: "pending", error: "timeout" })
    })

    test("holds back sends to one host over its rate, without using up attempts", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const store = await made.open()
      const push = service(store, time)
      const total = Push.RATE.maxRequests + 5
      for (let index = 0; index < total; index++) {
        await push.create(`run_${index}`, { url: hook.url() })
        await push.notify(completed(`run_${index}`))
      }
      for (let tick = 0; tick < 5; tick++) await push.tick()
      expect(hook.received.length).toBe(Push.RATE.maxRequests)
      time.pass(Push.RATE.windowMs)
      await push.tick()
      expect(hook.received.length).toBe(total)
    })

    test("limits settings per task, and deleting drops what was owed", async () => {
      await using made = await make()
      using hook = receiver()
      const time = clock()
      const push = service(await made.open(), time)
      for (let index = 0; index < Push.MAX_CONFIGS_PER_TASK; index++)
        await push.create("run_a", { id: `n${index}`, url: hook.url() })
      await expect(push.create("run_a", { url: hook.url() })).rejects.toThrow(Push.RefusedError)
      await push.notify(completed("run_a"))
      for (const setting of await push.list("run_a")) {
        await push.delete("run_a", setting.id)
        await push.delete("run_a", setting.id)
      }
      await push.tick()
      expect(hook.received.length).toBe(0)
      expect(await push.get("run_a", "n0")).toBeUndefined()
    })
  })
}
