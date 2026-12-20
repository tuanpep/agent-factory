import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Settings } from "../src/settings"

describe("Settings contracts", () => {
  test("fills behavior defaults including registry and egress", () => {
    const settings = Settings.Info.parse({})
    expect(settings).toMatchObject({
      maxSteps: 10,
      maxTokens: 2048,
      workspace: "workspace",
      artifactWrites: false,
      permission: {},
      registry: { allowEnv: [], autoPromote: true },
      egress: { approvedInternalHosts: [] },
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
