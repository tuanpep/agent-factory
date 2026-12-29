import { expect, test } from "bun:test"

import { IdentityStore } from "@xone/builder/identity-store"

import { Password } from "../src/auth/password"
import { Bootstrap } from "../src/bootstrap"

const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("bootstrap admin requires env on an empty store and never overwrites existing accounts", async () => {
  const identity = IdentityStore.memory()
  await expect(Bootstrap.admin(identity, {})).rejects.toThrow("No accounts exist yet")
  await expect(
    Bootstrap.admin(identity, {
      XONE_BOOTSTRAP_ADMIN_EMAIL: "Admin@Example.TEST",
      XONE_BOOTSTRAP_ADMIN_PASSWORD: "short",
    }),
  ).rejects.toThrow("password")
  expect(await identity.listUsers()).toEqual([])

  const created = await Bootstrap.admin(identity, {
    XONE_BOOTSTRAP_ADMIN_EMAIL: "Admin@Example.TEST",
    XONE_BOOTSTRAP_ADMIN_PASSWORD: "bootstrap-pass-123",
    XONE_BOOTSTRAP_ADMIN_NAME: "Root",
  })
  expect(created).toBe(true)
  const [account] = await identity.listUsers()
  expect(account).toMatchObject({ email: "admin@example.test", name: "Root", role: "admin", disabled: false })
  expect(await Password.verify("bootstrap-pass-123", account!.passwordHash)).toBe(true)
  expect(JSON.stringify(account)).not.toContain("bootstrap-pass-123")

  const again = await Bootstrap.admin(identity, {
    XONE_BOOTSTRAP_ADMIN_EMAIL: "other@example.test",
    XONE_BOOTSTRAP_ADMIN_PASSWORD: "other-bootstrap-pass-123",
  })
  expect(again).toBe(false)
  expect((await identity.listUsers()).map((user) => user.email)).toEqual(["admin@example.test"])
}, 30_000)

test("secret keyring and cookie secure env parsing validate strictly", async () => {
  expect(await Bootstrap.secretKeyring({})).toBeUndefined()
  await expect(Bootstrap.secretKeyring({ XONE_SECRET_KEYS: `k1:${KEY}` })).rejects.toThrow("XONE_SECRET_KEY_ACTIVE")
  await expect(
    Bootstrap.secretKeyring({ XONE_SECRET_KEYS: `k1:${KEY}`, XONE_SECRET_KEY_ACTIVE: "missing" }),
  ).rejects.toThrow("not in keys")
  await expect(
    Bootstrap.secretKeyring({ XONE_SECRET_KEYS: "k1:not-base64", XONE_SECRET_KEY_ACTIVE: "k1" }),
  ).rejects.toThrow()
  await expect(
    Bootstrap.secretKeyring({
      XONE_SECRET_KEYS: `k1:${Buffer.alloc(16, 1).toString("base64")}`,
      XONE_SECRET_KEY_ACTIVE: "k1",
    }),
  ).rejects.toThrow("32 bytes")
  await expect(Bootstrap.secretKeyring({ XONE_SECRET_KEYS: "bad", XONE_SECRET_KEY_ACTIVE: "k1" })).rejects.toThrow(
    "id:base64key",
  )
  expect(
    await Bootstrap.secretKeyring({ XONE_SECRET_KEYS: `k1:${KEY},k2:${KEY}`, XONE_SECRET_KEY_ACTIVE: "k2" }),
  ).toEqual({ active: "k2", keys: { k1: KEY, k2: KEY } })

  expect(Bootstrap.cookieSecure({})).toBe(false)
  expect(Bootstrap.cookieSecure({ XONE_COOKIE_SECURE: "1" })).toBe(true)
  expect(Bootstrap.cookieSecure({ XONE_COOKIE_SECURE: "TRUE" })).toBe(true)
  expect(Bootstrap.cookieSecure({ XONE_COOKIE_SECURE: "0" })).toBe(false)
  expect(Bootstrap.cookieSecure({ XONE_ALLOWED_HOSTS: "localhost,127.0.0.1,[::1]" })).toBe(false)
  expect(Bootstrap.cookieSecure({ XONE_ALLOWED_HOSTS: "localhost:3000,[::1]:3002" })).toBe(false)
  expect(Bootstrap.cookieSecure({ XONE_ALLOWED_HOSTS: "example.com" })).toBe(true)
  expect(Bootstrap.cookieSecure({ XONE_ALLOWED_HOSTS: "localhost,example.com" })).toBe(true)
  expect(Bootstrap.cookieSecure({ XONE_ALLOWED_HOSTS: "example.com", XONE_COOKIE_SECURE: "0" })).toBe(false)
  expect(Bootstrap.cookieSecure({ XONE_ALLOWED_HOSTS: "localhost", XONE_COOKIE_SECURE: "1" })).toBe(true)
})

test("a patterned key may open old secrets but never be the active one", async () => {
  for (const weak of [Buffer.alloc(32), Buffer.alloc(32, 7), Buffer.from("abcdabcdabcdabcdabcdabcdabcdabcd")]) {
    const encoded = weak.toString("base64")
    const refused = Bootstrap.secretKeyring({ XONE_SECRET_KEYS: `k1:${encoded}`, XONE_SECRET_KEY_ACTIVE: "k1" })
    await expect(refused).rejects.toThrow("not random")
    await expect(refused).rejects.not.toThrow(encoded)
    const env = { XONE_SECRET_KEYS: `k1:${encoded},k2:${KEY}`, XONE_SECRET_KEY_ACTIVE: "k2" }
    expect(await Bootstrap.secretKeyring(env)).toMatchObject({ active: "k2" })
  }
})
