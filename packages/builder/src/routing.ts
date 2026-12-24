export * as Routing from "./routing"

import type { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import type { ModelChoice } from "@xone/contracts/model-choice"
import type { Run } from "@xone/contracts/run"

/**
 * Picks a compiled routing choice for one run. A choice replaces the agent's prompt, its recorded parts and, with a
 * profile, its models. Tools, permissions, guards and limits are never touched.
 */

export interface Choice {
  profile?: string
  prompt: string
  parts?: Run.PartPin[]
  model?: { provider: string; model?: string; fallbacks?: { provider: string; model: string }[] }
}

export interface Table {
  /** Hash of the rules and selections, pinned on each run. */
  revision: string
  rules: (Choice & { id: string; when: ModelChoice.Predicate[] })[]
  default: Choice
}

/** What rules are matched against. `role` and `region` come from the account, never from anything a run was sent. */
export interface Facts {
  role?: string
  region?: string
  origin?: string
  inputs?: Record<string, unknown>
}

/** Whether every model the choice names is still approved under its profile. */
export type Approved = (profile: string, models: readonly ModelChoice.Fallback[]) => boolean

/** The first rule whose conditions all hold. */
export function match<T extends { when: ModelChoice.Predicate[] }>(rules: readonly T[], facts: Facts) {
  const value = (field: string) => {
    if (field === "user.role") return facts.role
    if (field === "user.region") return facts.region
    if (field === "run.origin") return facts.origin
    const name = field.slice("input.".length)
    return facts.inputs && Object.hasOwn(facts.inputs, name) ? facts.inputs[name] : undefined
  }
  return rules.find((rule) =>
    rule.when.every((predicate) => (predicate.in as unknown[]).includes(value(predicate.field))),
  )
}

/** The agent with the matching choice applied. A choice whose profile was revoked is refused, never replaced. */
export function select(agent: Agent.Info, table: Table, facts: Facts, approved: Approved): Agent.Info {
  const rule = match(table.rules, facts)
  const { profile, prompt, parts, model } = rule ?? table.default
  if (profile !== undefined) {
    const models = model
      ? [{ provider: model.provider, model: model.model ?? "" }, ...(model.fallbacks ?? [])]
      : ([] as ModelChoice.Fallback[])
    if (!models.length || !approved(profile, models))
      throw new Engine.ConflictError(
        `Model profile '${profile}' selected by ${rule ? `routing rule '${rule.id}'` : "the routing default"} is no longer approved`,
      )
  }
  const { route: _, ...base } = agent
  return {
    ...base,
    prompt,
    ...(parts ? { parts } : {}),
    ...model,
    routed: { rule: rule?.id ?? null, revision: table.revision, ...(profile === undefined ? {} : { profile }) },
  }
}
