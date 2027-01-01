export * as Governance from "./governance"

import type { Agent } from "@xone/agent/agent"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Tool } from "@xone/agent/tool"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Permission } from "@xone/contracts/permission"
import type { Toolbox } from "@xone/contracts/toolbox"

export type RiskClass = "read" | "write" | "destructive"

const RANK: Record<AgentRecord.RiskTier, number> = { sensitive: 1, assisted: 2, "read-only": 3 }

/** The stricter of the tool's effect and its risk label. */
export function riskOf(tool: Pick<Tool.Info, "effect" | "readOnly" | "risk">): RiskClass {
  const effect = Tool.effectOf(tool)
  const labeled = tool.risk ?? (effect === "read" ? "read" : "write")
  if (labeled === "destructive") return "destructive"
  if (labeled === "write" || effect !== "read") return "write"
  return "read"
}

/** What one tier does with a call of this class. Unset tier still asks before a write. */
export function action(tier: AgentRecord.RiskTier | null, risk: RiskClass): Permission.Action {
  if (risk === "read") return "allow"
  if (risk === "write") return tier === "read-only" ? "deny" : "ask"
  if (tier === "sensitive" || tier === null) return "ask"
  return "deny"
}

export function proposed(tools: readonly Pick<Tool.Info, "effect" | "readOnly" | "risk">[]): AgentRecord.RiskTier {
  const risks = tools.map(riskOf)
  if (risks.includes("destructive")) return "sensitive"
  if (risks.includes("write")) return "assisted"
  return "read-only"
}

/** True when `next` is stricter than `current`. An unset tier is the loosest. */
export function tightens(next: AgentRecord.RiskTier, current: AgentRecord.RiskTier | null): boolean {
  return current === null || RANK[next] > RANK[current]
}

/** Which tools an approver let run unasked. */
export type Earned = (tool: Pick<Tool.Info, "name" | "pin">) => boolean

export function rules(
  tools: readonly Pick<Tool.Info, "name" | "effect" | "readOnly" | "risk" | "pin">[],
  tier: AgentRecord.RiskTier | null,
  earned?: Earned,
): Permission.Ruleset {
  return Object.fromEntries(
    tools.flatMap((tool) => {
      const risk = riskOf(tool)
      if (risk === "read") return []
      // Only a reversible write in tier 2 can be earned: never a destructive one, never tier 1 or 3.
      const unasked = risk === "write" && tier === "assisted" && earned?.(tool)
      return [[tool.name, unasked ? "allow" : action(tier, risk)] as const]
    }),
  )
}

/** Writes stay locked so a saved or run-wide "always" cannot cover them. */
export function locked(tools: readonly Pick<Tool.Info, "name" | "effect" | "readOnly" | "risk">[]): string[] {
  return tools.filter((tool) => riskOf(tool) !== "read").map((tool) => tool.name)
}

/** Joins the tier and the launch write rule to a compiled agent. Observe mode leaves the agent unchanged. */
export function hold(
  agent: Agent.Info,
  tier: AgentRecord.RiskTier | null,
  enforce: boolean,
  earned?: Earned,
): Agent.Info {
  if (!enforce) return agent
  const tools = [...agent.tools, ...(agent.deferred ?? [])]
  const permission = { ...(agent.permission ?? {}) }
  for (const [tool, floor] of Object.entries(rules(tools, tier, earned))) {
    // The whole rule, not one decision: a pattern that denies some resources keeps denying them.
    const current = permission[tool] ?? permission["*"] ?? "allow"
    Object.assign(permission, PermissionPolicy.strictest({ [tool]: current }, { [tool]: floor }))
  }
  const noRemember = [...new Set([...(agent.noRemember ?? []), ...locked(tools)])]
  return { ...agent, permission, ...(noRemember.length ? { noRemember } : {}) }
}

export interface Change {
  tool: string
  from: Permission.Action
  to: Permission.Action
}

/**
 * Calls that enforcing the tier and the write rule would start asking about or refuse. A write somebody saved an
 * "always" for runs unasked today, so it counts as allowed.
 */
export function changes(
  agent: Agent.Info,
  tier: AgentRecord.RiskTier | null,
  saved: readonly Permission.SavedRule[] = [],
): Change[] {
  const governed = hold(agent, tier, true)
  return [...agent.tools, ...(agent.deferred ?? [])].flatMap((tool) => {
    const ruled = PermissionPolicy.evaluateAll(agent.permission ?? {}, tool.name, [], Tool.effectOf(tool))
    const remembered =
      !(agent.noRemember ?? []).includes(tool.name) &&
      saved.some(
        (rule) =>
          rule.action === "allow" && rule.tool === tool.name && (rule.agentID === null || rule.agentID === agent.id),
      )
    const from = ruled === "ask" && remembered ? "allow" : ruled
    const to = PermissionPolicy.evaluateAll(governed.permission ?? {}, tool.name, [], Tool.effectOf(tool))
    const unlocked = riskOf(tool) !== "read" && !(agent.noRemember ?? []).includes(tool.name)
    if (from === to && !unlocked) return []
    if (from === to && unlocked && from !== "allow") return []
    return [{ tool: tool.name, from, to: from === to ? "ask" : to }]
  })
}

type RiskSource = {
  type: string
  id?: string
  operations?: readonly { name: string; risk: Toolbox.Risk }[]
}

/** Operation risks on a toolbox spec, keyed by source and operation. */
export function operationRisks(spec: { sources: readonly RiskSource[] }): Map<string, Toolbox.Risk> {
  const risks = new Map<string, Toolbox.Risk>()
  for (const source of spec.sources) {
    if (source.type !== "api" && source.type !== "openapi") continue
    for (const operation of source.operations ?? []) risks.set(`${source.id}.${operation.name}`, operation.risk)
  }
  return risks
}

export function riskChanged(before: { sources: readonly RiskSource[] }, after: { sources: readonly RiskSource[] }) {
  const previous = operationRisks(before)
  return [...operationRisks(after)].some(([key, risk]) => previous.has(key) && previous.get(key) !== risk)
}
