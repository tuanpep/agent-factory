export * as ReleaseWebhooks from "./release-webhooks"

import { Id } from "@xone/contracts/id"
import type { Settings } from "@xone/contracts/settings"
import { Webhook } from "@xone/contracts/webhook"
import { HttpRequest } from "@xone/tools/http-request"

import type { Builder } from "./builder"
import { webhookSecretName, type WebhookFact } from "./domains/shared"
import { Webhooks } from "./webhooks"

/** What delivering a publish or label move to webhook targets needs. */
export interface Input {
  options: Pick<Builder.Options, "resolveSecret" | "webhookTimeoutMs">
  settings: () => Settings.Info
  /** The environment-backed secret resolver, asked when the server resolver has no value. */
  resolveEnv: (name: string) => string | undefined
  approvedInternalHosts: () => string[]
  /** Passed to the egress policy of every delivery. */
  gate: (url: URL) => void
}

export function create(deps: Input) {
  const { options, approvedInternalHosts } = deps
  /** Signing secrets resolved for targets, kept for redaction. */
  const webhookSecrets = new Map<string, string>()

  /** Resolves one webhook target's signing secret from the server resolver, then the environment. */
  async function resolveWebhookSecret(name: string) {
    let value: string | undefined
    if (options.resolveSecret) {
      try {
        value = await options.resolveSecret(name)
      } catch {
        value = undefined
      }
    }
    if (value === undefined || value.length === 0) {
      try {
        value = deps.resolveEnv(name)
      } catch {
        value = undefined
      }
    }
    if (value === undefined || value.length === 0) {
      webhookSecrets.delete(name)
      return undefined
    }
    webhookSecrets.set(name, value)
    return value
  }

  /**
   * Delivers one signed publish or label-move fact to every matching admin-configured target. Delivery is
   * best-effort: failures never fail or roll back the publish or label move, and no secret value is ever written to
   * the payload, headers, history or error text.
   */
  async function emitWebhook(fact: WebhookFact) {
    try {
      const targets = (deps.settings().webhooks?.targets ?? []).filter((target) => Webhook.matches(target, fact.event))
      if (!targets.length) return
      const payload = Webhook.Payload.parse({
        event: fact.event,
        type: fact.event,
        action: fact.action,
        item: { id: fact.itemID, kind: fact.kind, name: fact.name },
        itemID: fact.itemID,
        kind: fact.kind,
        name: fact.name,
        version: fact.version,
        label: fact.label,
        hash: fact.hash,
        time: new Date().toISOString(),
        ...(fact.actor === undefined ? {} : { actor: fact.actor }),
        ...(fact.from === undefined ? {} : { from: fact.from }),
        ...(fact.reason === undefined ? {} : { reason: fact.reason }),
      })
      const rawBody = Webhooks.encode(payload)
      const eventID = Id.create("webhookEvent")
      const timestamp = String(Math.floor(Date.now() / 1000))
      await Promise.allSettled(
        targets.map(async (target) => {
          const secretName = webhookSecretName(target)
          if (!secretName) return
          const secret = await resolveWebhookSecret(secretName)
          if (!secret) return
          const url = new URL(target.url)
          await HttpRequest.send({
            url,
            method: "POST",
            headers: Webhooks.headers(target, secret, fact.event, rawBody, eventID, timestamp),
            body: rawBody,
            policy: {
              allowHosts: [url.hostname],
              approvedInternalHosts: [...approvedInternalHosts(), url.hostname],
              gate: deps.gate,
            },
            timeoutMs: options.webhookTimeoutMs ?? 5000,
            maxBytes: 8 * 1024,
            maxRedirects: 2,
          })
        }),
      )
    } catch {
      // Delivery is best-effort and never changes the outcome of a publish or label move.
    }
  }

  return { emit: emitWebhook, secrets: webhookSecrets }
}
