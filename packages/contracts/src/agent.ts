export * as Agent from "./agent"

import { z } from "zod"
import { Id } from "./id"
import { Inputs } from "./inputs"

/** `primary` agents take tasks from people; `subagent` agents only run when another agent delegates to them. */
export const Mode = z.enum(["primary", "subagent", "all"])
export type Mode = z.infer<typeof Mode>

/** What clients may know about an agent. Prompts and rules stay on the server. */
export const Summary = z.object({
  /** What runs, sessions and saved approvals refer to. Agents defined in files use their name. */
  id: z.string(),
  name: z.string(),
  description: z.string(),
  mode: Mode,
  model: z.string(),
  tools: z.array(z.string()),
  /** Declared run input fields and accepted files, so clients can render a form and file picker. */
  input: Inputs.Spec.optional(),
})
export type Summary = z.infer<typeof Summary>

const limit = z.number().int().positive()

/** Effective default permission counts for one risk class, ignoring resource-specific patterns. */
export const RiskCounts = z.object({
  allow: z.number().int().nonnegative(),
  ask: z.number().int().nonnegative(),
  deny: z.number().int().nonnegative(),
})
export type RiskCounts = z.infer<typeof RiskCounts>

/** Effective tool risk summary: compiled tools grouped by risk and default permission decision. */
export const RiskSummary = z.object({
  read: RiskCounts,
  write: RiskCounts,
  destructive: RiskCounts,
})
export type RiskSummary = z.infer<typeof RiskSummary>

/** Display-only projection of a compiled saved agent, for the admin detail response. */
export const Effective = z.object({
  model: z.string(),
  maxSteps: z.object({ value: limit, source: z.enum(["agent", "server"]) }),
  runTokenBudget: z.discriminatedUnion("source", [
    z.object({ source: z.literal("agent"), value: limit }),
    z.object({ source: z.literal("unset") }),
  ]),
  completionTokenLimit: z.object({ value: limit, source: z.enum(["agent", "server"]) }).optional(),
  tools: z.array(z.string()),
  promptComponents: z.array(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("block"), id: Id.Prompt, name: z.string() }),
      z.object({ kind: z.literal("agent") }),
      z.object({ kind: z.literal("skills") }),
      z.object({ kind: z.literal("knowledge") }),
      z.object({ kind: z.literal("tools") }),
    ]),
  ),
  policies: z.array(z.string()),
  ownRules: z.boolean(),
  ceiling: z.discriminatedUnion("source", [
    z.object({ source: z.literal("registry"), name: z.string() }),
    z.object({ source: z.literal("server") }),
  ]),
  /** Effective risk and default permission counts for the compiled tools. */
  riskSummary: RiskSummary.optional(),
})
export type Effective = z.infer<typeof Effective>
