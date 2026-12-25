export * as ProviderSwitch from "./provider-switch"

import { ModelCapabilities } from "@xone/agent/model/capabilities"
import { Model } from "@xone/agent/model"
import type { SwitchGate } from "@xone/agent/switch-gate"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Provider } from "@xone/contracts/provider"
import { ProviderSwitch as Contract } from "@xone/contracts/provider-switch"
import type { Settings } from "@xone/contracts/settings"

/**
 * The approvals behind one approved provider switch: what an agent's opt-in resolves to, why it may not be enabled and
 * whether an alternative may still be called.
 */

type FieldError = AgentSpec.FieldError

export interface Approvals {
  platform: Settings.Info["providerSwitch"]
  profiles: Settings.Info["modelProfiles"]
  /** Providers that can be called now: stored, with a key. */
  provider(id: string): Provider.Info | undefined
}

/**
 * The agent's profiles as models, in its order, each with the permitted destination its data would go to. A profile
 * that is gone or goes nowhere permitted is left out.
 */
export function alternatives(choice: Contract.Choice, approvals: Approvals): Contract.Alternative[] {
  return choice.profiles.flatMap((id) => {
    const profile = approvals.profiles.find((entry) => entry.id === id)
    const destination = profile && destinationOf(profile.provider, choice, approvals)
    return profile && destination
      ? [{ profile: id, provider: profile.provider, model: profile.model, destination }]
      : []
  })
}

/** Why this opt-in may not be saved or published: each alternative needs an approved pair and sufficient evidence. */
export function errors(spec: AgentSpec.Info, approvals: Approvals): FieldError[] {
  const choice = spec.providerSwitch
  if (!choice) return []
  const at = ["providerSwitch"]
  const platform = approvals.platform
  if (!platform?.pairs.length)
    return [{ path: at, message: "No provider pair is approved. An admin must approve one in the platform settings" }]
  if (!platform.threshold)
    return [
      {
        path: at,
        message: "No reliability threshold is set. An admin must set providerSwitch.threshold in the platform settings",
      },
    ]
  const threshold = platform.threshold
  const provider = spec.provider === undefined ? undefined : approvals.provider(spec.provider)
  const model = spec.model ?? provider?.models[0]
  if (!spec.provider || !model) return [{ path: at, message: "Select a model provider before enabling this" }]
  return choice.profiles.flatMap((id, index): FieldError[] => {
    const path = [...at, "profiles", index]
    const fail = (message: string) => [{ path, message }]
    const profile = approvals.profiles.find((entry) => entry.id === id)
    if (!profile) return fail(`Unknown model profile '${id}'`)
    if (profile.provider === spec.provider) return fail(`Profile '${id}' uses the agent's own provider`)
    if (!approvals.provider(profile.provider)?.models.includes(profile.model))
      return fail(`The model of profile '${id}' is not available`)
    if (!destinationOf(profile.provider, choice, approvals))
      return fail(`Profile '${id}' sends data to none of the permitted destinations`)
    const pair = pairOf(platform, { provider: spec.provider!, model }, profile)
    if (!pair) return fail(`The provider pair from '${model}' to profile '${id}' is not approved`)
    if (!Contract.sufficient(pair.evidence, threshold))
      return fail(
        `The evidence for profile '${id}' (${pair.evidence.successes}/${pair.evidence.samples}) does not reach the threshold (at least ${threshold.minimumSamples} samples and a success rate of ${threshold.minimumSuccessRate})`,
      )
    return []
  })
}

/** Targets and destinations of the platform settings that no stored provider can serve. */
export function settingErrors(platform: Contract.Platform, provider: Approvals["provider"]): FieldError[] {
  const known = (target: { provider: string; model: string }, path: (string | number)[]) => {
    const info = provider(target.provider)
    if (!info) return [{ path: [...path, "provider"], message: `Unknown model provider '${target.provider}'` }]
    if (info.models.includes(target.model)) return []
    return [
      { path: [...path, "model"], message: `Model '${target.model}' is not available in provider '${info.name}'` },
    ]
  }
  return [
    ...platform.pairs.flatMap((pair, index) => [
      ...known(pair.from, ["providerSwitch", "pairs", index, "from"]),
      ...known(pair.to, ["providerSwitch", "pairs", index, "to"]),
    ]),
    ...platform.destinations.flatMap((destination, index) =>
      destination.providers.flatMap((id, position) =>
        provider(id)
          ? []
          : [
              {
                path: ["providerSwitch", "destinations", index, "providers", position],
                message: `Unknown model provider '${id}'`,
              },
            ],
      ),
    ),
  ]
}

/**
 * Why `target` may not be called for this run under today's approvals. The pinned alternative says what was allowed;
 * current settings can only take it away. With `remaining` the request must also be known to fit in it.
 */
export function refusal(
  input: Parameters<SwitchGate.Approve>[0] & { approvals: Approvals; maxTokens: number },
): string | undefined {
  const { run, agent, target, request, remaining, approvals } = input
  const pinned = agent.approvedSwitch?.alternatives.find(
    (entry) => entry.provider === target.provider && entry.model === target.model,
  )
  if (!pinned || !agent.provider) return "not_pinned"
  const profile = approvals.profiles.find((entry) => entry.id === pinned.profile)
  if (profile?.provider !== pinned.provider || profile.model !== pinned.model) return "profile_revoked"
  const provider = approvals.provider(pinned.provider)
  if (!provider?.models.includes(pinned.model)) return "access_revoked"
  const platform = approvals.platform
  const destination = platform?.destinations.find((entry) => entry.id === pinned.destination)
  if (!destination?.providers.includes(pinned.provider)) return "destination_revoked"
  const pair = platform && pairOf(platform, { provider: agent.provider, model: run.model }, pinned)
  if (!pair) return "pair_revoked"
  if (!platform?.threshold || !Contract.sufficient(pair.evidence, platform.threshold)) return "evidence_insufficient"
  const tools = Model.visibleTools(request.tools ?? [], request.messages)
  if (tools.length && !pair.supports.tools) return "tools_unsupported"
  if (tools.some((tool) => tool.strict) && !pair.supports.strictSchemas) return "schema_unsupported"
  if (attaches(request) && !pair.supports.attachments) return "attachments_unsupported"
  const price = provider.pricing?.[pinned.model]
  const estimate = Math.ceil(JSON.stringify([request.messages, tools]).length / 4)
  const context = ModelCapabilities.of(provider, pinned.model).contextTokens
  if (context !== undefined && estimate + input.maxTokens > context) return "context_too_small"
  if (remaining?.tokens !== undefined && estimate + input.maxTokens > remaining.tokens) return "budget"
  if (remaining?.cost === undefined) return undefined
  // Money fails closed: without a price nothing shows the call fits.
  if (!price) return "price_unknown"
  const worst = (estimate * price.inputPerMTok + input.maxTokens * price.outputPerMTok) / 1_000_000
  return worst > remaining.cost ? "budget" : undefined
}

function pairOf(
  platform: Contract.Platform,
  from: { provider: string; model: string },
  to: { provider: string; model: string },
) {
  return platform.pairs.find(
    (pair) =>
      pair.from.provider === from.provider &&
      pair.from.model === from.model &&
      pair.to.provider === to.provider &&
      pair.to.model === to.model,
  )
}

/** The first of the agent's permitted destinations that the platform says this provider sends data to. */
function destinationOf(provider: string, choice: Contract.Choice, approvals: Approvals) {
  return choice.destinations.find((id) =>
    approvals.platform?.destinations.some((entry) => entry.id === id && entry.providers.includes(provider)),
  )
}

function attaches(request: Model.Request) {
  return request.messages.some(
    (message) =>
      message.role === "user" && Array.isArray(message.content) && message.content.some((part) => part.type !== "text"),
  )
}
