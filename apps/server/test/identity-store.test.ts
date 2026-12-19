import { describe, expect, test } from "bun:test"

import { IdentityStore } from "@xone/builder/identity-store"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { Id } from "@xone/contracts/id"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"

const adapters: [string, boolean, () => Promise<{ store: IdentityStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = IdentityStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !url,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresIdentityStore.open(database.url)
      return {
        store,
        dispose: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`identity store links: ${name}`, () => {
    test("stores provider + subject links uniquely and returns them by subject", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "linked@example.test",
          name: "Linked",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        expect(await store.identity("okta", "sub-1")).toBeUndefined()
        await store.createIdentity({ provider: "okta", subject: "sub-1", userID: account.id })
        expect(await store.identity("okta", "sub-1")).toEqual({
          provider: "okta",
          subject: "sub-1",
          userID: account.id,
        })
        expect(await store.identity("other", "sub-1")).toBeUndefined()
        expect(await store.identity("okta", "sub-2")).toBeUndefined()
        await expect(store.createIdentity({ provider: "okta", subject: "sub-1", userID: account.id })).rejects.toThrow()
        await store.createIdentity({ provider: "okta", subject: "sub-2", userID: account.id })
        expect(await store.identity("okta", "sub-2")).toMatchObject({ userID: account.id })
        expect(await store.identitiesForUser(account.id)).toEqual([
          { provider: "okta", subject: "sub-1", userID: account.id },
          { provider: "okta", subject: "sub-2", userID: account.id },
        ])
        expect(await store.deleteIdentity("okta", "sub-1", Id.create("user"))).toBe(false)
        expect(await store.deleteIdentity("okta", "sub-1", account.id)).toBe(true)
        expect(await store.identity("okta", "sub-1")).toBeUndefined()
        expect(await store.identitiesForUser(account.id)).toEqual([
          { provider: "okta", subject: "sub-2", userID: account.id },
        ])
      } finally {
        await dispose()
      }
    })
  })
})
