import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Id } from "../src/id"
import { Settings } from "../src/settings"

describe("Settings contracts", () => {
  test("fills behavior defaults including registry and egress", () => {
    const settings = Settings.Info.parse({})
    expect(settings).toMatchObject({
      maxSteps: 10,
      maxTokens: 2048,
      workspace: "workspace",
      artifactWrites: false,
      permission: { "*": "allow", write_file: "ask" },
      registry: { allowEnv: [], autoPromote: true },
      egress: { approvedInternalHosts: [] },
      knowledge: {},
      recovery: { resume: true, maxResumes: 3, leaseSeconds: 30 },
      permissionTimeoutSeconds: 600,
    })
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

  test("admin settings routes get and replace the whole persisted document", () => {
    expect(Api.routes.settings.get).toMatchObject({
      method: "GET",
      path: "/api/settings",
      response: Settings.Info,
    })
    expect(Api.routes.settings.update).toMatchObject({
      method: "PUT",
      path: "/api/settings",
      body: Settings.Info,
      response: Settings.Info,
    })
    expect(Api.routes.settings).not.toHaveProperty("egress")
    expect(Api.routes.settings).not.toHaveProperty("updateEgress")
  })
})
