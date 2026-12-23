export * as PermissionPolicy from "./policy"

import type { Permission } from "@xone/contracts/permission"

import type { Tool } from "../tool"

/**
 * Decides one tool call on one resource. The tool's own key beats `*`. Within a pattern map the
 * last matching pattern wins; a map with no match asks, so a gap never silently allows. With no rule at all,
 * the tool's effect decides: `read` allows, `idempotent` and `unsafe` ask.
 */
export function evaluate(
  ruleset: Permission.Ruleset,
  tool: string,
  resource?: string,
  effect?: Tool.Effect,
): Permission.Action {
  const rule = ruleset[tool] ?? ruleset["*"]
  if (rule === undefined) return effect === "read" ? "allow" : "ask"
  if (typeof rule === "string") return rule
  const match = Object.entries(rule).findLast((entry) => matches(entry[0], resource ?? ""))
  return match?.[1] ?? "ask"
}

/** The strictest decision over every resource a call touches. */
export function evaluateAll(
  ruleset: Permission.Ruleset,
  tool: string,
  resources: string[],
  effect?: Tool.Effect,
): Permission.Action {
  const actions = resources.length
    ? resources.map((resource) => evaluate(ruleset, tool, resource, effect))
    : [evaluate(ruleset, tool, undefined, effect)]
  if (actions.includes("deny")) return "deny"
  if (actions.includes("ask")) return "ask"
  return "allow"
}

/**
 * `evaluateAll` with saved approvals applied: a saved allow for this agent (or for any agent) and this user (or one
 * saved before users were recorded) lifts a resource from `ask` to `allow`. It never touches `deny` or `allow`, so a saved rule cannot loosen what the ruleset forbids.
 * A rule's pattern is `*` (the whole tool) or a resource name, compared exactly.
 */
export function evaluateSaved(
  ruleset: Permission.Ruleset,
  saved: Permission.SavedRule[],
  agentID: string | null,
  tool: string,
  resources: string[],
  userID?: string,
  effect?: Tool.Effect,
): Permission.Action {
  const covered = (resource?: string) =>
    saved.some(
      (rule) =>
        rule.action === "allow" &&
        rule.tool === tool &&
        (rule.agentID === null || rule.agentID === agentID) &&
        (rule.userID === undefined || rule.userID === userID) &&
        (rule.pattern === "*" || rule.pattern === resource),
    )
  const decide = (resource?: string) => {
    const action = evaluate(ruleset, tool, resource, effect)
    return action === "ask" && covered(resource) ? "allow" : action
  }
  const actions = resources.length ? resources.map(decide) : [decide()]
  if (actions.includes("deny")) return "deny"
  if (actions.includes("ask")) return "ask"
  return "allow"
}

/** Glob match: `*` is any run of characters, `?` one character. */
export function matches(pattern: string, value: string) {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  return new RegExp(`^${source}$`).test(value)
}

/** Layers an agent's rules over the base: for every key the agent sets, the agent's rule replaces the base's. */
export function merge(base: Permission.Ruleset, override?: Permission.Ruleset): Permission.Ruleset {
  return override ? { ...base, ...override } : base
}

const RANK: Record<Permission.Action, number> = { allow: 0, ask: 1, deny: 2 }

export function stricter(a: Permission.Action, b: Permission.Action): Permission.Action {
  return RANK[a] >= RANK[b] ? a : b
}

/**
 * A ruleset that is never looser than either input: for every tool key, the stricter action
 * (deny > ask > allow). A key one side leaves to its `*` rule is compared against that rule; a side with
 * no rule at all counts as `ask`. Two pattern maps are combined pattern by pattern, each pattern taking the
 * stricter of what both sides decide for it, and ordered allow, ask, deny so the strictest match wins.
 */
export function strictest(a: Permission.Ruleset, b: Permission.Ruleset): Permission.Ruleset {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  return Object.fromEntries(keys.map((key) => [key, combine(a[key] ?? a["*"] ?? "ask", b[key] ?? b["*"] ?? "ask")]))
}

type Rule = Permission.Ruleset[string]

function combine(a: Rule, b: Rule): Rule {
  if (typeof a === "string" && typeof b === "string") return stricter(a, b)
  if (typeof a === "string") return restrict(b as Record<string, Permission.Action>, a)
  if (typeof b === "string") return restrict(a, b)
  const patterns = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  const decided = patterns.map((pattern): [string, Permission.Action] => [
    pattern,
    stricter(evaluate({ t: a }, "t", pattern), evaluate({ t: b }, "t", pattern)),
  ])
  return Object.fromEntries(decided.toSorted((x, y) => RANK[x[1]] - RANK[y[1]]))
}

/** A pattern map held to at least `floor`: `allow` leaves it alone, `deny` denies everything. */
function restrict(map: Record<string, Permission.Action>, floor: Permission.Action): Rule {
  if (floor === "deny") return "deny"
  if (floor === "allow") return map
  return Object.fromEntries(Object.entries(map).map(([pattern, action]) => [pattern, stricter(action, "ask")]))
}
