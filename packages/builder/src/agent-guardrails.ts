export * as AgentGuardrails from "./agent-guardrails"

import type { Guard } from "@xone/agent/guard"
import { Guardrail } from "@xone/agent/guardrail"
import type { Model } from "@xone/agent/model"
import type { Registry } from "@xone/contracts/registry"
import type { Settings } from "@xone/contracts/settings"
import { HttpRequest } from "@xone/tools/http-request"

import type { Builder } from "./builder"

/** What a compiled guardrail reaches: a classifier's model, an HTTP check and the secrets it sends. */
export interface Input {
  options: Pick<Builder.Options, "model" | "resolveSecret">
  settings: () => Settings.Info
  providerModel: (provider: string, model: string | undefined, purpose: "judge") => Model.Info
  /** Passed to the egress policy of an HTTP guardrail's request. */
  gate: (url: URL) => void
  redactionValues: () => string[]
}

export function create(deps: Input) {
  const { options, providerModel, redactionValues } = deps
  /** Values resolved for HTTP guardrail credentials, kept for redacting records, events and test results. */
  const guardrailSecrets = new Map<string, string>()

  /** Resolves a classifier guardrail's Studio provider and model through the Model port. */
  function classifierModel(target: Guardrail.ClassifierTarget): Model.Info {
    if (options.model) return options.model
    return providerModel(target.provider, target.model, "judge")
  }

  /** Posts a guardrail subject through the shared transport, which inspects and pins every hop with Egress. */
  async function guardrailHttp(request: Guardrail.HttpRequest): Promise<Guardrail.HttpResponse> {
    const url = new URL(request.url)
    const response = await HttpRequest.send({
      url,
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: request.body,
      auth: request.credential
        ? [
            {
              hosts: [url.host],
              scheme: url.protocol === "https:" ? "https" : "http",
              in: "header",
              name: request.credential.header,
              value: request.credential.value,
            },
          ]
        : [],
      policy: {
        allowHosts: [url.hostname],
        approvedInternalHosts: deps.settings().egress.approvedInternalHosts,
        gate: deps.gate,
      },
      timeoutMs: 10_000,
      maxBytes: 64 * 1024,
      maxRedirects: 2,
      overflow: "error",
    })
    return { status: response.status, body: response.body }
  }

  async function resolveGuardrailSecret(name: string): Promise<string | undefined> {
    if (!options.resolveSecret) return undefined
    const value = await options.resolveSecret(name)
    if (value === undefined || value.length === 0) guardrailSecrets.delete(name)
    else guardrailSecrets.set(name, value)
    return value
  }

  function compileGuardrail(item: Registry.Of<"guardrail">, version: number): Guard.Guard {
    return Guardrail.compile(item.spec, {
      id: item.id,
      version,
      knownSecrets: () => redactionValues(),
      model: (target) => classifierModel(target),
      http: (request) => guardrailHttp(request),
      ...(options.resolveSecret ? { resolveSecret: resolveGuardrailSecret } : {}),
    })
  }

  return { compile: compileGuardrail, resolveSecret: resolveGuardrailSecret, secrets: guardrailSecrets }
}
