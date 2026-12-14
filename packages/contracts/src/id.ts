export * as Id from "./id"

import { z } from "zod"

import { Identifier } from "./identifier"

/** Prefix of every ID kind the builder stores. IDs come from `Identifier.ascending(prefix)`. */
export const prefixes = {
  agent: "agt",
  provider: "prv",
  mcpServer: "mcp",
  httpTool: "htl",
  skill: "skl",
  instruction: "inb",
  change: "chg",
  testCase: "tst",
  evalRun: "evr",
} as const
export type Kind = keyof typeof prefixes

/** A schema for IDs of one kind such as `agt_m4x2k9c0001a3f`: the prefix, `_`, then lowercase letters and digits. */
function schema(prefix: string) {
  return z.string().regex(new RegExp(`^${prefix}_[a-z0-9]+$`), `Expected an ID starting with ${prefix}_`)
}

export const Agent = schema(prefixes.agent)
export const Provider = schema(prefixes.provider)
export const McpServer = schema(prefixes.mcpServer)
export const HttpTool = schema(prefixes.httpTool)
export const Skill = schema(prefixes.skill)
export const Instruction = schema(prefixes.instruction)
export const Change = schema(prefixes.change)
export const TestCase = schema(prefixes.testCase)
export const EvalRun = schema(prefixes.evalRun)

/** Any versioned configuration ID (`settings` is the one fixed ID). Used where the kind varies, such as run pins. */
export const Config = z.union([z.literal("settings"), Agent, Provider, McpServer, HttpTool, Skill, Instruction])
export type Config = z.infer<typeof Config>

export function create(kind: Kind) {
  return Identifier.ascending(prefixes[kind])
}
