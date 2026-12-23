export * as Evidence from "./evidence"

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
