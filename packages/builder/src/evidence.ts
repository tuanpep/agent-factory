export * as Evidence from "./evidence"

import type { ContextBudget } from "@xone/contracts/context-budget"
import type { Event } from "@xone/contracts/event"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Run } from "@xone/contracts/run"

/** Shown in place of a knowledge tool's output once any passage in it may no longer be read. */
export const WITHHELD = "Unavailable source: a passage this call returned can no longer be shown."

/** Citations as the viewer may see them now; `Builder.knowledge.resolveCitations` bound to one actor. */
export type Resolve = (citations: readonly Knowledge.Citation[]) => Promise<Knowledge.Citation[]>

/**
 * Applies current access to stored run records before they are served. What is stored is never rewritten. The model's
 * own answer is served as it was written.
 */
export async function run<T extends Pick<Run.Info, "citations">>(info: T, resolve: Resolve): Promise<T> {
  return info.citations?.length ? { ...info, citations: await resolve(info.citations) } : info
}

export async function event<T extends Event.Info | Event.Ephemeral>(input: T, resolve: Resolve): Promise<T> {
  if (input.type === "context.selected") return { ...input, entries: await entries(input.entries, resolve) }
  if (input.type !== "run.finished" && input.type !== "tool.finished") return input
  if (!input.citations?.length) return input
  const citations = await resolve(input.citations)
  return {
    ...input,
    citations,
    // The output of a knowledge call quotes the same passages.
    ...(input.type === "tool.finished" && citations.some((citation) => citation.unavailable)
      ? { output: WITHHELD }
      : {}),
  }
}

/** A reference to a source the viewer may not read now is withheld; the sizes and reasons stay. */
function entries(input: readonly ContextBudget.Entry[], resolve: Resolve): Promise<ContextBudget.Entry[]> {
  return Promise.all(
    input.map(async (entry) => {
      if (!entry.knowledge?.length) return entry
      const checked = await resolve(
        entry.knowledge.map((passage) => ({ ...passage, knowledgeBaseName: "", documentName: "", text: "" })),
      )
      if (!checked.some((citation) => citation.unavailable)) return entry
      const { knowledge: _, ...rest } = entry
      return { ...rest, source: "unavailable", unavailable: true as const }
    }),
  )
}
