import { describe, expect, test } from "bun:test"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { DirectoryStore } from "../src/directory-store"
import { PostgresDirectoryStore } from "../src/directory-store/postgres"

if (!url) console.log("Skipping the PostgreSQL directory store tests: XONE_TEST_DATABASE_URL is not set")

const adapters = {
  memory: async () => ({ store: DirectoryStore.memory(), [Symbol.asyncDispose]: async () => {} }),
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresDirectoryStore.open(database.url)
    return {
      store,
      [Symbol.asyncDispose]: async () => {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

const at = "2030-01-01T00:00:00.000Z"

for (const [name, open] of Object.entries(adapters))
  describe.skipIf(name === "postgres" && !url)(`${name} directory store`, () => {
    test("one credential at a time", async () => {
      await using context = await open()
      const { store } = context
      expect(await store.credential()).toBeUndefined()
      await store.putCredential({ tokenHash: "a", createdAt: at, createdBy: "usr_a" })
      await store.touchCredential("a", at)
      expect(await store.credential()).toMatchObject({ tokenHash: "a", lastUsedAt: at })
      await store.putCredential({ tokenHash: "b", createdAt: at, createdBy: "usr_a" })
      expect(await store.credential()).toEqual({ tokenHash: "b", createdAt: at, createdBy: "usr_a" })
      expect(await store.removeCredential()).toBe(true)
      expect(await store.removeCredential()).toBe(false)
    })

    test("users, groups, part-wise membership and the dry run list", async () => {
      await using context = await open()
      const { store } = context
      const link = {
        userID: "usr_a",
        userName: "a@example.test",
        disabledByDirectory: false,
        grantedAdmin: false,
        removed: false,
        createdAt: at,
        updatedAt: at,
      }
      await store.putUser(link)
      await store.putUser({ ...link, removed: true })
      expect(await store.users()).toEqual([{ ...link, removed: true }])
      const group = { id: "dgr_a", displayName: "Builders", createdAt: at, updatedAt: at }
      await store.putGroup(group)
      await store.addMembers("dgr_a", ["usr_a"])
      await store.addMembers("dgr_a", ["usr_a", "usr_b"])
      expect(await store.members()).toHaveLength(2)
      await store.removeUser("usr_a")
      expect(await store.members()).toEqual([{ groupID: "dgr_a", userID: "usr_b" }])
      expect(await store.users()).toEqual([])
      await store.removeGroup("dgr_a")
      expect(await store.members()).toEqual([])
      expect(await store.groups()).toEqual([])
      await store.putPlanned({ key: "user:a", action: "create", name: "A", agents: [], at })
      await store.putPlanned({ key: "user:a", action: "disable", name: "A", agents: [], at })
      expect(await store.planned()).toMatchObject([{ action: "disable" }])
      await store.clearPlanned()
      expect(await store.planned()).toEqual([])
    })
  })
