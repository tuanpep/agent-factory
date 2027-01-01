export * as Completion from "./completion"

import type { Completion as Rules } from "@xone/agent/completion"
import { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Completion as Contract } from "@xone/contracts/completion"

import { Scoring } from "./scoring"

type Price = Parameters<typeof Host.costOf>[1]

export interface Providers {
  /** Undefined for a provider that does not exist or has no usable key. */
  provider(id: string): { models: readonly string[]; pricing?: Readonly<Record<string, Price>> } | undefined
  /** The one model, with no fallbacks: only the priced one is called. */
  model(provider: string, name: string, purpose?: "judge"): Model.Info
  /** The most a reply may hold. */
  maxTokens(): number
}

type Selection = Pick<AgentSpec.Info, "provider" | "model">

/** The provider and model the judge uses: its own, or else the agent's. */
function target(judge: Contract.Judge, agent: Selection, providers: Providers) {
  const provider = judge.provider ?? agent.provider
  if (provider === undefined) return undefined
  const model =
    judge.model ?? (judge.provider === undefined ? agent.model : undefined) ?? providers.provider(provider)?.models[0]
  return { provider, model }
}

/** A policy that names a judge's provider and model, as a release keeps it. */
export function pin(policy: Contract.Policy, agent: Selection, providers: Providers): Contract.Policy {
  if (!policy.enabled || !policy.judge) return policy
  const chosen = target(policy.judge, agent, providers)
  return chosen?.model === undefined
    ? policy
    : { ...policy, judge: { ...policy.judge, provider: chosen.provider, model: chosen.model } }
}

/** What a judge that was named cannot be: an unknown provider, or a model its provider does not list. */
export function errors(policy: Contract.Policy | undefined, agent: Selection, providers: Providers) {
  const judge = policy?.enabled ? policy.judge : undefined
  if (!judge || (judge.provider === undefined && judge.model === undefined)) return []
  const provider = judge.provider ?? agent.provider
  const record = provider === undefined ? undefined : providers.provider(provider)
  const at = (field: string, message: string) => [{ path: ["completion", "judge", field], message }]
  if (!record) return at(judge.provider === undefined ? "model" : "provider", "Select a usable model provider")
  return judge.model !== undefined && !record.models.includes(judge.model)
    ? at("model", `Model '${judge.model}' is not one the provider lists`)
    : []
}

/** The engine's rules for an agent, or nothing while its policy is off. */
export function compile(
  policy: Contract.Policy | undefined,
  agent: Selection,
  providers: Providers,
): Rules.Rules | undefined {
  if (!policy?.enabled) return undefined
  const judge = policy.judge
  const rules = {
    evidence: policy.evidence,
    ...(policy.maxCorrections === undefined ? {} : { maxCorrections: policy.maxCorrections }),
  }
  if (!judge) return rules
  return {
    ...rules,
    judge: {
      rubricVersion: judge.rubric.version,
      threshold: judge.threshold,
      timeoutMs: judge.timeoutSeconds * 1000,
      maxCost: judge.maxCost,
      verdict: Scoring.parseVerdict,
      prepare(input) {
        const chosen = target(judge, agent, providers)
        const record = chosen && providers.provider(chosen.provider)
        if (!chosen?.model || !record || !record.models.includes(chosen.model)) return { unavailable: "unconfigured" }
        const price = record.pricing?.[chosen.model]
        if (!price) return { unavailable: "unpriced" }
        const messages = Scoring.judgeMessages({
          run: { task: input.task, answer: input.answer, status: "completed" },
          events: [],
          messages: input.messages,
          rubric: judge.rubric.text,
          secrets: input.secrets,
          final: true,
        })
        // Three characters a token overestimates most text, and the reply is bounded by the platform's limit.
        const sent = Math.ceil(JSON.stringify(messages).length / 3)
        const output = providers.maxTokens()
        return {
          model: providers.model(chosen.provider, chosen.model, "judge"),
          messages,
          outputSchema: Scoring.VERDICT_SCHEMA,
          estimate: { tokens: sent + output, cost: Host.costOf({ input: sent, output }, price) },
          price: (usage) => Host.costOf(usage, price),
        }
      },
    },
  }
}
