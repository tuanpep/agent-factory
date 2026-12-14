export * as Id from "./id"

import { z } from "zod"

import { Identifier } from "./identifier"

/** Prefix of every ID kind the builder stores. IDs come from `Identifier.ascending(prefix)`. */
export const prefixes = {
  agent: "agt",
  policy: "pol",
  skill: "skl",
  mcp: "mcp",
  prompt: "prm",
  file: "fil",
} as const
export type Kind = keyof typeof prefixes

/** IDs of one kind such as `agt_m4x2k9c0001a3f`: the prefix, `_`, then lowercase letters and digits. */
function schema(prefix: string) {
  return z.string().regex(new RegExp(`^${prefix}_[a-z0-9]+$`), `Expected an ID starting with ${prefix}_`)
}

export const Agent = schema(prefixes.agent)
export const Policy = schema(prefixes.policy)
export const Skill = schema(prefixes.skill)
export const McpServer = schema(prefixes.mcp)
export const Prompt = schema(prefixes.prompt)
export const File = schema(prefixes.file)

export function create(kind: Kind) {
  return Identifier.ascending(prefixes[kind])
}

export function agent() {
  return create("agent")
}
