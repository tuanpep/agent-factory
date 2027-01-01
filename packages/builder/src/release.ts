export * as Release from "./release"

import { PermissionPolicy } from "@xone/agent/permission/policy"
import type { Permission } from "@xone/contracts/permission"
import { Release as Contract } from "@xone/contracts/release"

import { Hash } from "./hash"

/** A manifest's evidence identity: equal digests mean equal pinned behavior. */
export function digest(manifest: Contract.Manifest): string {
  // Canonical JSON sorts keys, but the last matching permission pattern wins, so that order is hashed too.
  const order = nodes(manifest.agent).map((node) =>
    Object.entries(node.platform.permission).map(([tool, rule]) => [
      tool,
      typeof rule === "string" ? rule : Object.entries(rule),
    ]),
  )
  return Hash.sha256({ manifest, order })
}

/** The node and every delegation target frozen under it. */
export function nodes(node: Contract.Node): Contract.Node[] {
  return [node, ...node.subagents.flatMap((entry) => nodes(entry.node))]
}

/** The registry items, toolboxes, knowledge bases and providers a release cannot run without. */
export function references(manifest: Contract.Manifest): Set<string> {
  return new Set(
    nodes(manifest.agent).flatMap((node) => [
      ...(node.routing ? [...node.routing.rules, node.routing.default] : []).flatMap((choice) => [
        ...choice.prompts.map((part) => part.id),
        ...(choice.model?.provider ? [choice.model.provider] : []),
        ...(choice.model?.fallbacks.map((fallback) => fallback.provider) ?? []),
      ]),
      ...node.parts.map((part) => part.id),
      ...(node.platform.ceiling ? [node.platform.ceiling.id] : []),
      ...node.guardrails.map((guardrail) => guardrail.id),
      ...node.tools.flatMap((tool) => (tool.toolboxID ? [tool.toolboxID] : [])),
      ...node.knowledgeBases.map((base) => base.id),
      ...(node.completion?.judge?.provider ? [node.completion.judge.provider] : []),
      ...(node.model.provider ? [node.model.provider] : []),
      ...node.model.fallbacks.map((fallback) => fallback.provider),
      ...(node.model.alternatives ?? []).map((entry) => entry.provider),
      ...(node.platform.compaction.model ? [node.platform.compaction.model.provider] : []),
    ]),
  )
}

/** Rules that differ from `before`: what was added or changed since. */
export function changed(before: Permission.Ruleset, now: Permission.Ruleset): Permission.Ruleset {
  return Object.fromEntries(Object.entries(now).filter(([key, rule]) => !same(rule, before[key])))
}

/**
 * Holds `rules` to `cap`, never loosening either. Only keys the cap decides are touched, so a tool neither side
 * mentions keeps the default its effect gives it.
 */
export function narrow(rules: Permission.Ruleset, cap: Permission.Ruleset): Permission.Ruleset {
  const keys = [...new Set([...Object.keys(rules), ...Object.keys(cap)])]
  return Object.fromEntries(
    keys.flatMap((key): [string, Permission.Ruleset[string]][] => {
      const floor = cap[key] ?? cap["*"]
      const held = rules[key] ?? rules["*"]
      if (held === undefined) return floor === undefined || floor === "allow" ? [] : [[key, floor]]
      // Combining equal maps would reorder their patterns, so an unchanged rule is kept as written.
      if (floor === undefined || floor === "allow" || same(held, floor)) return [[key, held]]
      return [[key, PermissionPolicy.strictest({ [key]: held }, { [key]: floor })[key]!]]
    }),
  )
}

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}
