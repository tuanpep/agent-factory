import { describe, expect, test } from "bun:test"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { ChannelStore } from "../src/channel-store"
import { PostgresChannelStore } from "../src/channel-store/postgres"

if (!url) console.log("Skipping the PostgreSQL channel store tests: XONE_TEST_DATABASE_URL is not set")

/** An empty store of each kind, closed and gone after the test. */
const adapters = {
  memory: async () => {
    const store = ChannelStore.memory()
    return { store, [Symbol.asyncDispose]: () => store.close() }
  },
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresChannelStore.open(database.url)
    return {
      store,
      [Symbol.asyncDispose]: async () => {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

const at = (minute: number) => new Date(Date.UTC(2030, 0, 1, 0, minute)).toISOString()
const sealed = { keyID: "k1", alg: "AES-256-GCM" as const, nonce: "n", ciphertext: "c" }

const binding = (id: string): ChannelStore.BindingRecord => ({
  binding: {
    id,
    name: "Support",
    agentID: "agt",
    workspaceID: "W1",
    outboundURL: "https://channel.example.test",
    approvals: "link",
    createdBy: "usr",
    createdAt: at(0),
    disabledAt: null,
  },
  inbound: sealed,
  outbound: sealed,
})

const event = (eventID: string, minute: number): ChannelStore.EventRecord => ({
  bindingID: "chn_a",
  workspaceID: "W1",
  eventID,
  state: "received",
  digest: "d",
  text: "hello",
  receivedAt: at(minute),
})

const action = (id: string, intent: "once" | "reject"): ChannelStore.ActionRecord => ({
  id,
  bindingID: "chn_a",
  workspaceID: "W1",
  threadID: "T1",
  senderID: "U1",
  userID: "usr",
  waitID: "wat_a",
  attempt: 1,
  intent,
  expiresAt: at(10),
  usedAt: null,
})

const delivery = (id: string, identity: string): ChannelStore.DeliveryRecord => ({
  id,
  bindingID: "chn_a",
  runID: "run_a",
  identity,
  senderID: "U1",
  userID: "usr",
  message: { key: identity, workspaceID: "W1", threadID: "T1", text: "hi", link: "/" },
  state: "pending",
  attempts: 0,
  nextAt: at(1),
  revision: 1,
})

// One suite, run against every adapter: the port's contract, not an implementation.
for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`ChannelStore (${name})`, () => {
    test("bindings keep the first disable time until they are enabled", async () => {
      await using made = await make()
      const store = made.store
      await store.createBinding(binding("chn_a"))
      expect(await store.listBindings()).toEqual([binding("chn_a")])
      expect((await store.setDisabled("chn_a", at(1)))?.binding.disabledAt).toBe(at(1))
      expect((await store.setDisabled("chn_a", at(2)))?.binding.disabledAt).toBe(at(1))
      expect((await store.setDisabled("chn_a", null))?.binding.disabledAt).toBeNull()
      expect((await store.binding("chn_a"))?.binding.disabledAt).toBeNull()
      expect(await store.setDisabled("chn_none", at(1))).toBeUndefined()
    })

    test("a sender is mapped once per binding", async () => {
      await using made = await make()
      const store = made.store
      const sender = { bindingID: "chn_a", senderID: "U1", userID: "usr_a", createdBy: "usr", createdAt: at(0) }
      expect(await store.addSender(sender)).toBe(true)
      expect(await store.addSender({ ...sender, userID: "usr_b" })).toBe(false)
      expect(await store.addSender({ ...sender, bindingID: "chn_b" })).toBe(true)
      expect(await store.sender("chn_a", "U1")).toEqual(sender)
      expect(await store.listSenders("chn_a")).toEqual([sender])
      expect(await store.removeSender("chn_a", "U1")).toBe(true)
      expect(await store.removeSender("chn_a", "U1")).toBe(false)
      expect(await store.sender("chn_a", "U1")).toBeUndefined()
    })

    test("an event ID is claimed once per binding and workspace, and done is final", async () => {
      await using made = await make()
      const store = made.store
      const claims = await Promise.all([1, 2, 3].map(() => store.claimEvent(event("E1", 2))))
      expect(claims.filter((claim) => claim.created)).toHaveLength(1)
      expect((await store.claimEvent({ ...event("E1", 3), digest: "other" })).event.digest).toBe("d")
      expect((await store.claimEvent({ ...event("E1", 3), workspaceID: "W2" })).created).toBe(true)
      await store.claimEvent(event("E2", 1))
      expect((await store.openEvents()).map((entry) => entry.eventID)).toEqual(["E2", "E1", "E1"])

      await store.saveEvent({ ...event("E1", 2), state: "done", text: undefined })
      await store.saveEvent({ ...event("E1", 2), state: "dispatched", runID: "run_a" })
      expect(await store.event(event("E1", 2))).toMatchObject({ state: "done" })
      expect((await store.openEvents()).map((entry) => entry.eventID)).toEqual(["E2", "E1"])
    })

    test("a thread and an action are claimed once, and an action is used once", async () => {
      await using made = await make()
      const store = made.store
      const thread = { bindingID: "chn_a", workspaceID: "W1", threadID: "T1", userID: "usr_a", sessionID: "s1" }
      expect(await store.claimThread(thread)).toEqual(thread)
      expect(await store.claimThread({ ...thread, userID: "usr_b", sessionID: "s2" })).toEqual(thread)
      expect(await store.thread("chn_a", "W1", "T1")).toEqual(thread)
      expect(await store.thread("chn_a", "W1", "T2")).toBeUndefined()

      expect(await store.claimAction(action("cha_a", "once"))).toEqual(action("cha_a", "once"))
      expect((await store.claimAction(action("cha_b", "once"))).id).toBe("cha_a")
      expect((await store.claimAction(action("cha_c", "reject"))).id).toBe("cha_c")
      const used = await Promise.all([store.useAction("cha_a", at(1)), store.useAction("cha_a", at(2))])
      expect(used.toSorted()).toEqual([false, true])
      expect((await store.action("cha_a"))?.usedAt).not.toBeNull()
      expect(await store.action("cha_b")).toBeUndefined()
    })

    test("a delivery is owed once per binding, run and identity, and one writer wins each revision", async () => {
      await using made = await make()
      const store = made.store
      await store.enqueue(delivery("chd_a", "answer"))
      await store.enqueue(delivery("chd_b", "answer"))
      await store.enqueue(delivery("chd_c", "wait:1"))
      expect((await store.deliveries("chn_a")).map((entry) => entry.id)).toEqual(["chd_a", "chd_c"])
      expect(await store.due(at(0))).toEqual([])
      const [first] = await store.due(at(1))

      const saved = await Promise.all([
        store.saveDelivery({ ...first!, state: "sending", nextAt: at(5) }),
        store.saveDelivery({ ...first!, state: "sending", nextAt: at(5) }),
      ])
      const won = saved.filter((entry) => entry !== undefined)
      expect(won).toHaveLength(1)
      expect((await store.due(at(1))).map((entry) => entry.id)).toEqual(["chd_c"])
      expect((await store.due(at(5))).map((entry) => entry.state)).toEqual(["sending", "pending"])
      await store.saveDelivery({ ...won[0]!, state: "delivered", reference: "r" })
      expect((await store.due(at(9))).map((entry) => entry.id)).toEqual(["chd_c"])
    })
  })
}
