import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Id } from "../src/id"
import { Settings } from "../src/settings"

describe("Settings contracts", () => {
  test("fills behavior defaults including registry and egress", () => {
    const settings = Settings.Info.parse({})
    expect(settings).toMatchObject({
      maxSteps: 10,
      maxStepsCeiling: 100,
      maxTokens: 8192,
      maxTokensCeiling: 1_000_000,
      workspace: "workspace",
      artifactWrites: false,
      permission: {},
      guardrails: [],
      registry: { allowEnv: [], autoPromote: true },
      egress: { approvedInternalHosts: [] },
      mcpServer: { enabled: true },
      a2aServer: { enabled: false },
      knowledge: { context: true },
      recovery: { resume: true, maxResumes: 3, leaseSeconds: 30 },
      permissionTimeoutSeconds: 600,
      unattended: { onAsk: "reject", waitSeconds: 86_400 },
      governance: { mode: "observe" },
    })
  })

  test("unattended ask policy defaults to reject and accepts wait", () => {
    expect(Settings.Info.parse({}).unattended).toEqual({ onAsk: "reject", waitSeconds: 86_400 })
    expect(Settings.Info.parse({ unattended: { onAsk: "wait" } }).unattended).toEqual({
      onAsk: "wait",
      waitSeconds: 86_400,
    })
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
    ).toEqual({ embedding: { provider, model: "text-embedding-3-small" }, context: true })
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

  test("SSO providers default to OIDC and accept GitHub", () => {
    const oidc = Settings.SsoProvider.parse({
      id: "okta",
      name: "Okta",
      issuer: "https://id.example.test",
      clientID: "client-1",
      clientSecretRef: "OIDC_CLIENT_SECRET",
    })
    expect(oidc.kind).toBe("oidc")
    expect(
      Settings.SsoProvider.parse({
        id: "github",
        name: "GitHub",
        kind: "github",
        issuer: "https://github.com",
        clientID: "github-client",
        clientSecretRef: "GITHUB_CLIENT_SECRET",
      }).kind,
    ).toBe("github")
    expect(
      Settings.SsoProvider.safeParse({
        id: "github",
        name: "GitHub",
        kind: "github",
        issuer: "https://example.test",
        clientID: "github-client",
        clientSecretRef: "GITHUB_CLIENT_SECRET",
      }).success,
    ).toBe(false)
  })

  test("compaction.model is optional and names a provider and model", () => {
    expect(Settings.Info.parse({}).compaction.model).toBeUndefined()
    const provider = Id.create("provider")
    expect(Settings.Info.parse({ compaction: { model: { provider, model: "mini" } } }).compaction.model).toEqual({
      provider,
      model: "mini",
    })
    expect(Settings.Info.safeParse({ compaction: { model: { provider: "prv_bad", model: "mini" } } }).success).toBe(
      false,
    )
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
