import { describe, expect, test } from "bun:test"

import { Settings } from "../src/settings"
import { Webhook } from "../src/webhook"

const url = "https://ci.example.com/hooks/xone"

describe("webhook contracts", () => {
  test("targets carry a signing secret reference and reject inline secret values", () => {
    const target = Webhook.Target.parse({
      id: "ci",
      url,
      secretRef: "CI_WEBHOOK_SECRET",
      events: ["registry.published"],
    })
    expect(target).toEqual({
      id: "ci",
      url,
      secretRef: "CI_WEBHOOK_SECRET",
      events: ["registry.published"],
    })

    expect(
      Webhook.Target.safeParse({ url, secretName: "CI_WEBHOOK_SECRET", signingSecret: "SIGNING_KEY" }).success,
    ).toBe(true)
    expect(Webhook.Target.safeParse({ url }).success).toBe(false)
    expect(Webhook.Target.safeParse({ url, secretRef: "not a name" }).success).toBe(false)
    expect(Webhook.Target.safeParse({ url: "file:///tmp/hook", secretRef: "CI_WEBHOOK_SECRET" }).success).toBe(false)
    expect(Webhook.Target.safeParse({ url, secretRef: "CI_WEBHOOK_SECRET", secretValue: "raw-value" }).success).toBe(
      false,
    )
    expect(Webhook.Target.safeParse({ url, secretRef: "CI_WEBHOOK_SECRET", value: "raw-value" }).success).toBe(false)
    expect(
      Webhook.Target.safeParse({ url, secretRef: "CI_WEBHOOK_SECRET", signingSecretValue: "raw-value" }).success,
    ).toBe(false)
  })

  test("settings persist webhook targets as references and accept the target-array shorthand", () => {
    expect(Settings.Info.parse({}).webhooks).toEqual({ targets: [] })
    const parsed = Settings.Info.parse({
      webhooks: [
        { url, secretRef: "CI_WEBHOOK_SECRET", events: ["agent.published", "published"] },
        { url: `${url}/label`, secret: "LABEL_WEBHOOK_SECRET", events: ["promoted", "rolled_back"] },
      ],
    })
    expect(parsed.webhooks.targets).toEqual([
      { url, secretRef: "CI_WEBHOOK_SECRET", events: ["agent.published", "published"] },
      { url: `${url}/label`, secret: "LABEL_WEBHOOK_SECRET", events: ["promoted", "rolled_back"] },
    ])
    expect(JSON.stringify(parsed)).not.toContain("raw-value")
    expect(
      Settings.Info.safeParse({ webhooks: [{ url, secretRef: "CI_WEBHOOK_SECRET", secretValue: "raw-value" }] })
        .success,
    ).toBe(false)
  })

  test("target event filters match full names, actions and scopes", () => {
    const target = Webhook.Target.parse({ url, secretRef: "CI_WEBHOOK_SECRET" })
    expect(Webhook.matches(target, "registry.published")).toBe(true)
    expect(Webhook.matches({ ...target, enabled: false }, "registry.published")).toBe(false)
    expect(Webhook.matches({ ...target, events: ["registry.published"] }, "registry.published")).toBe(true)
    expect(Webhook.matches({ ...target, events: ["registry.published"] }, "agent.published")).toBe(false)
    expect(Webhook.matches({ ...target, events: ["published"] }, "agent.published")).toBe(true)
    expect(Webhook.matches({ ...target, events: ["promoted"] }, "registry.promoted")).toBe(true)
    expect(Webhook.matches({ ...target, events: ["rolled_back"] }, "agent.rolled_back")).toBe(true)
    expect(Webhook.matches({ ...target, events: ["agent"] }, "agent.published")).toBe(true)
    expect(Webhook.matches({ ...target, events: ["agent"] }, "registry.published")).toBe(false)
  })
})
