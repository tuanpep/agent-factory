import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Api } from "../src/api"
import { Auth } from "../src/auth"
import { Id } from "../src/id"
import { Secret } from "../src/secret"
import { Settings } from "../src/settings"

/** The provider schema of the release before `type`, so a rollback can still read what this one stores. */
const PreviousSsoProvider = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  name: z.string().trim().min(1),
  issuer: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//.test(value)),
  clientID: z.string().min(1),
  clientSecretRef: Secret.Name,
  allowedEmailDomains: z.array(z.string().trim().min(1)).default([]),
  defaultRole: Auth.Role.default("contributor"),
  autoProvision: z.boolean().default(false),
})

describe("Settings contracts", () => {
  test("fills behavior defaults including registry and egress", () => {
    const settings = Settings.Info.parse({})
    expect(settings).toMatchObject({
      maxSteps: 10,
      maxStepsCeiling: 100,
      maxTokens: 2048,
      maxTokensCeiling: 1_000_000,
      workspace: "workspace",
      artifactWrites: false,
      permission: {},
      guardrails: [],
      registry: { allowEnv: [], autoPromote: true },
      egress: { approvedInternalHosts: [] },
      mcpServer: { enabled: true },
      knowledge: {},
      recovery: { resume: true, maxResumes: 3, leaseSeconds: 30 },
      permissionTimeoutSeconds: 600,
      unattended: { onAsk: "reject" },
    })
  })

  test("unattended ask policy defaults to reject and accepts wait", () => {
    expect(Settings.Info.parse({}).unattended).toEqual({ onAsk: "reject" })
    expect(Settings.Info.parse({ unattended: { onAsk: "wait" } }).unattended).toEqual({ onAsk: "wait" })
    expect(Settings.Info.safeParse({ unattended: { onAsk: "block" } }).success).toBe(false)
  })

  test("validates registry environment names and egress hosts", () => {
    expect(Settings.Info.parse({ registry: { allowEnv: ["FLIGHTS_TOKEN"] } }).registry.allowEnv).toEqual([
      "FLIGHTS_TOKEN",
    ])
    expect(Settings.Info.safeParse({ registry: { allowEnv: ["not a name"] } }).success).toBe(false)
    expect(Settings.Info.parse({ registry: { autoPromote: false } }).registry.autoPromote).toBe(false)
    expect(Settings.Info.safeParse({ registry: { autoPromote: "yes" } }).success).toBe(false)
    expect(
      Settings.Info.parse({ egress: { approvedInternalHosts: [" 127.0.0.1 "] } }).egress.approvedInternalHosts,
    ).toEqual(["127.0.0.1"])
    expect(Settings.Info.safeParse({ egress: { approvedInternalHosts: [""] } }).success).toBe(false)
    const provider = Id.create("provider")
    expect(
      Settings.Info.parse({ knowledge: { embedding: { provider, model: "text-embedding-3-small" } } }).knowledge,
    ).toEqual({ embedding: { provider, model: "text-embedding-3-small" } })
    expect(Settings.Info.safeParse({ knowledge: { embedding: { provider: "prv_bad", model: "m" } } }).success).toBe(
      false,
    )
  })

  test("optional artifact retention caps age in days and defaults off", () => {
    expect(Settings.Info.parse({})).not.toHaveProperty("artifactRetentionDays")
    expect(Settings.Info.parse({ artifactRetentionDays: 30 }).artifactRetentionDays).toBe(30)
    expect(Settings.Info.safeParse({ artifactRetentionDays: 0 }).success).toBe(false)
  })

  test("limit ceilings must be positive integers", () => {
    expect(Settings.Info.parse({ maxStepsCeiling: 25, maxTokensCeiling: 5000 })).toMatchObject({
      maxStepsCeiling: 25,
      maxTokensCeiling: 5000,
    })
    expect(Settings.Info.safeParse({ maxStepsCeiling: 0 }).success).toBe(false)
    expect(Settings.Info.safeParse({ maxStepsCeiling: 1.5 }).success).toBe(false)
    expect(Settings.Info.safeParse({ maxTokensCeiling: -1 }).success).toBe(false)
    expect(Settings.Info.safeParse({ maxTokensCeiling: 1.5 }).success).toBe(false)
  })

  test("admin settings routes get and replace the whole persisted document", () => {
    expect(Api.routes.settings.get).toMatchObject({
      method: "GET",
      path: "/api/settings",
      response: Settings.Detail,
    })
    expect(Api.routes.settings.update).toMatchObject({
      method: "PUT",
      path: "/api/settings",
      body: Settings.UpdateInput,
      response: Settings.Detail,
    })
    expect(Api.routes.settings).not.toHaveProperty("egress")
    expect(Api.routes.settings).not.toHaveProperty("updateEgress")
  })
})

describe("SSO provider settings", () => {
  const base = { id: "acme", name: "Acme", clientID: "client-1", clientSecretRef: "OIDC_CLIENT_SECRET" }
  const issuer = "https://id.example.test"

  test("a stored provider without a type is generic OIDC", () => {
    expect(Settings.SsoProvider.parse({ ...base, issuer, defaultRole: "admin" })).toMatchObject({
      type: "oidc",
      issuer,
      defaultRole: "admin",
    })
    expect(Settings.SsoProvider.safeParse(base).success).toBe(false)
  })

  test("social providers have a fixed issuer and never create admins", () => {
    for (const type of ["google", "github"] as const) {
      const fixed = Settings.SSO_ISSUERS[type]
      expect(Settings.SsoProvider.parse({ ...base, type }).issuer).toBe(fixed)
      expect(Settings.SsoProvider.parse({ ...base, type, issuer: fixed }).issuer).toBe(fixed)
      expect(Settings.SsoProvider.safeParse({ ...base, type, issuer }).success).toBe(false)
      expect(Settings.SsoProvider.safeParse({ ...base, type, defaultRole: "admin" }).success).toBe(false)
    }
  })

  test("stored records of every type still parse under the previous schema", () => {
    for (const input of [
      { ...base, issuer },
      { ...base, type: "google" },
      { ...base, type: "github" },
    ]) {
      const stored = JSON.parse(JSON.stringify(Settings.SsoProvider.parse(input)))
      expect(PreviousSsoProvider.safeParse(stored).success).toBe(true)
      expect(Settings.SsoProvider.parse(stored)).toEqual(stored)
    }
  })
})
