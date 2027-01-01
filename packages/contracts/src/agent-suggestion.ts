export * as AgentSuggestion from "./agent-suggestion"

import { z } from "zod"

import { AgentTest } from "./agent-test"
import { Id } from "./id"
import { Toolbox } from "./toolbox"

/** The draft being refined, as the editor holds it. */
export const Current = z.strictObject({
  name: z.string().max(100),
  description: z.string().max(2000).default(""),
  prompt: z.string().max(100_000).default(""),
  /** `tools` unset means every tool of the toolbox. */
  tools: z
    .array(z.strictObject({ toolbox: Id.Toolbox, tools: z.array(z.string().max(200)).max(500).optional() }))
    .max(100)
    .default([]),
  knowledgeBases: z.array(Id.KnowledgeBase).max(100).default([]),
})
export type Current = z.infer<typeof Current>

export const Input = z.strictObject({
  /** What the agent should do, or how the current draft should change, in the author's words. */
  description: z.string().trim().min(1, "Describe the agent").max(4000),
  /** The provider that writes the suggestion and that the draft then uses. Unset uses the platform default model. */
  provider: Id.Provider.optional(),
  /** Refine this draft instead of proposing a new agent. */
  current: Current.optional(),
})
export type Input = z.infer<typeof Input>

/** A proposed agent for the author to review. Nothing of it is saved until the author creates the draft. */
export const Info = z.object({
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  tools: z.array(
    z.object({
      toolbox: Id.Toolbox,
      name: z.string(),
      /** The published version the draft would select. */
      version: z.union([z.number().int().positive(), Toolbox.VersionRange]),
      operations: z.array(
        z.object({
          /** As `ToolboxRef.tools` names it. */
          operation: z.string(),
          /** As the model and test assertions name it. */
          tool: z.string(),
          description: z.string(),
          risk: Toolbox.Risk,
        }),
      ),
    }),
  ),
  knowledgeBases: z.array(z.object({ id: Id.KnowledgeBase, name: z.string(), description: z.string() })),
  cases: z.array(AgentTest.CaseInput),
  /**
   * References of the draft being refined that its author is not offered. The proposal says nothing about them, so the
   * editor keeps them as they are.
   */
  kept: z.object({ toolboxes: z.array(Id.Toolbox), knowledgeBases: z.array(Id.KnowledgeBase) }).optional(),
  /** Cost of the model call, when the provider has a price for the model. */
  cost: z.number().nonnegative().optional(),
})
export type Info = z.infer<typeof Info>
