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

    test("creates an account with its identity, or neither", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = (email: string) => ({
          id: Id.create("user"),
          email,
          name: "Provisioned",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        })
        const first = account("first@example.test")
        await store.createUserWithIdentity(first, { provider: "okta", subject: "sub-1" })
        expect(await store.user(first.id)).toMatchObject({ email: "first@example.test" })
        expect(await store.identity("okta", "sub-1")).toEqual({ provider: "okta", subject: "sub-1", userID: first.id })

        // A taken identity leaves no orphan account.
        const second = account("second@example.test")
        await expect(store.createUserWithIdentity(second, { provider: "okta", subject: "sub-1" })).rejects.toThrow()
        expect(await store.user(second.id)).toBeUndefined()
        expect(await store.userByEmail("second@example.test")).toBeUndefined()
        expect((await store.identity("okta", "sub-1"))?.userID).toBe(first.id)

        // A taken email leaves no identity.
        const third = account("FIRST@example.test")
        await expect(store.createUserWithIdentity(third, { provider: "okta", subject: "sub-3" })).rejects.toThrow()
        expect(await store.identity("okta", "sub-3")).toBeUndefined()
        expect(await store.listUsers()).toHaveLength(1)
      } finally {
        await dispose()
      }
    })

    test("stores sealed MFA fields and identity audit events", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "mfa@example.test",
          name: "MFA",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        expect(await store.user(account.id)).toEqual(account)

        const updated = {
          ...account,
          mfa: {
            secret: "sealed-active",
            pendingSecret: "sealed-pending",
            recoveryCodes: ["hash-1", "hash-2"],
            lastUsedStep: 58_000_000,
          },
          updatedAt: "2026-01-02T00:00:00.000Z",
        }
        await store.updateUser(updated)
        expect(await store.user(account.id)).toEqual(updated)

        const cleared = { ...account, updatedAt: "2026-01-03T00:00:00.000Z" }
        await store.updateUser(cleared)
        expect(await store.user(account.id)).toEqual(cleared)

        await store.recordAuthEvent({ userID: account.id, type: "mfa.enrolled", time: now })
        await store.recordAuthEvent({ userID: account.id, type: "passkey.registered", time: now, detail: "Laptop" })
        await store.recordAuthEvent({
          userID: account.id,
          type: "mfa.verify_failed",
          time: "2026-01-01T00:00:01.000Z",
          detail: "verify:invalid_code",
        })
        expect(await store.authEvents()).toEqual([
          { userID: account.id, type: "mfa.enrolled", time: now },
          { userID: account.id, type: "passkey.registered", time: now, detail: "Laptop" },
          {
            userID: account.id,
            type: "mfa.verify_failed",
            time: "2026-01-01T00:00:01.000Z",
            detail: "verify:invalid_code",
          },
        ])
      } finally {
        await dispose()
      }
    })

    test("stores multiple passkeys with their metadata and round-trips counter and lastUsedAt", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "passkeys@example.test",
          name: "Passkeys",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        const first = {
          name: "Laptop",
          credentialID: "credential-one",
          publicKey: "public-key-one",
          counter: 0,
          transports: ["internal"],
          createdAt: now,
        }
        const second = {
          name: "Phone",
          credentialID: "credential-two",
          publicKey: "public-key-two",
          counter: 3,
          transports: ["hybrid", "usb"],
          createdAt: "2026-01-02T00:00:00.000Z",
          lastUsedAt: "2026-01-03T00:00:00.000Z",
        }
        const withPasskeys = {
          ...account,
          passkeys: [first, second],
          updatedAt: "2026-01-03T00:00:00.000Z",
        }
        await store.updateUser(withPasskeys)
        expect(await store.user(account.id)).toEqual(withPasskeys)

        const updated = {
          ...withPasskeys,
          passkeys: [{ ...first, counter: 1, lastUsedAt: "2026-01-04T00:00:00.000Z" }, second],
          updatedAt: "2026-01-04T00:00:00.000Z",
        }
        await store.updateUser(updated)
        expect(await store.user(account.id)).toEqual(updated)

        const cleared = { ...account, updatedAt: "2026-01-05T00:00:00.000Z" }
        await store.updateUser(cleared)
        expect(await store.user(account.id)).toEqual(cleared)
      } finally {
        await dispose()
      }
    })

    test("stores service accounts and explicit run-as grants", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const user = {
          id: Id.create("user"),
          email: "owner@example.test",
          name: "Owner",
          role: "admin" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        const service = {
          id: Id.create("user"),
          email: "service@service.invalid",
          name: "Service",
          role: "contributor" as const,
          passwordHash: null,
          disabled: false,
          service: true,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(user)
        await store.createUser(service)
        expect(await store.user(service.id)).toMatchObject({ id: service.id, service: true })
        expect(await store.user(user.id)).not.toHaveProperty("service")

        const grant = { userID: user.id, granteeID: service.id, createdAt: now }
        await store.createRunAsGrant(grant)
        await store.createRunAsGrant({ ...grant, createdAt: "2026-01-02T00:00:00.000Z" })
        expect(await store.hasRunAsGrant(user.id, service.id)).toBe(true)
        expect(await store.hasRunAsGrant(service.id, user.id)).toBe(false)
        expect(await store.listRunAsGrants(user.id)).toEqual([grant])
        expect(await store.listRunAsGrants(service.id)).toEqual([grant])
        expect(await store.listRunAsGrants()).toEqual([grant])
        expect(await store.deleteRunAsGrant(user.id, service.id)).toBe(true)
        expect(await store.deleteRunAsGrant(user.id, service.id)).toBe(false)
        expect(await store.hasRunAsGrant(user.id, service.id)).toBe(false)
      } finally {
        await dispose()
      }
    })
  })
})
