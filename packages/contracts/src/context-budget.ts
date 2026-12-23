export * as ContextBudget from "./context-budget"

import { z } from "zod"

import { Id } from "./id"

/**
 * What a part of a model request is. `instructions`, `tools`, `task` and `response` (the room kept for the reply) are
 * mandatory; the others are trimmed when space is limited.
 */
export const Category = z.enum([
  "instructions",
  "tools",
  "task",
  "response",
  "history",
  "preferences",
  "knowledge",
  "skills",
  "attachments",
  "tool_results",
])
export type Category = z.infer<typeof Category>

/** `required` is mandatory content; `fits` was optional and had room; `over_budget` did not. */
export const Reason = z.enum(["required", "fits", "over_budget"])
export type Reason = z.infer<typeof Reason>

/** A knowledge passage behind an entry, checked against the viewer's access whenever the entry is served. */
export const Passage = z.object({
  knowledgeBaseID: Id.KnowledgeBase,
  documentID: Id.KnowledgeDocument,
  chunkIndex: z.number().int().nonnegative(),
  revision: z.string().optional(),
})
export type Passage = z.infer<typeof Passage>

/** One candidate for a request. It names its source and never holds its content. */
export const Entry = z.object({
  category: Category,
  /** An ID or a position, such as `memory:mem_…`, `turn:2` or `tool:read_file:call_1`. */
  source: z.string(),
  included: z.boolean(),
  reason: Reason,
  /** Estimated tokens, about four characters each. */
  tokens: z.number().int().nonnegative(),
  knowledge: z.array(Passage).optional(),
  /** Set when served to someone who may no longer read the source: the reference is then withheld. */
  unavailable: z.literal(true).optional(),
})
export type Entry = z.infer<typeof Entry>

/** What one step's request was built from. */
export interface Selection {
  step: number
  windowTokens: number
  entries: Entry[]
  /** The mandatory content did not fit, so no request was sent. */
  overflow?: true
}

export interface Total {
  category: Category
  /** Estimated tokens sent (or, for `response`, kept free). */
  included: number
  omitted: number
  omittedCount: number
}

/** The inspector's figures, derived from recorded entries alone: one row per category that has any. */
export function totals(entries: readonly Entry[]): Total[] {
  return Category.options.flatMap((category) => {
    const own = entries.filter((entry) => entry.category === category)
    if (!own.length) return []
    const sum = (list: readonly Entry[]) => list.reduce((total, entry) => total + entry.tokens, 0)
    const omitted = own.filter((entry) => !entry.included)
    return [
      {
        category,
        included: sum(own.filter((entry) => entry.included)),
        omitted: sum(omitted),
        omittedCount: omitted.length,
      },
    ]
  })
}
