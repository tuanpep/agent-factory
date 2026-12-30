export * as ResultTool from "./result"

import { z } from "zod"

import type { Store } from "../store"
import { Tool } from "../tool"

export const NAME = "read_result"
/** Characters per page at most. A page also stays within the run's tool output cap, so it is never cut again. */
export const PAGE_CHARS = 12_000

/** Where a successful call reads from. The caller pages the result after it has checked it. */
export interface Reading {
  id: string
  offset: number
  trust: Tool.Trust
  total: number
}

/**
 * The `read_result` tool. It answers the whole stored text, which is not for the model yet: `opened` says which page
 * was asked for, so the caller can run its guards over the whole text before it cuts the page out.
 */
export function create(
  read: (id: string) => Promise<Store.StoredResult | undefined>,
  opened: (callID: string, reading: Reading) => void,
): Tool.Info {
  return Tool.define({
    name: NAME,
    readOnly: true,
    description: [
      "Read the whole of a tool result that was cut or cleared, one page at a time.",
      "Use the id its marker names. Call again with the offset the page gives to read on.",
    ].join(" "),
    input: z.object({
      id: z.string().describe("The result id named in the marker."),
      offset: z.number().int().nonnegative().nullish().describe("Where to start reading. Null for the start."),
    }),
    async execute(input, context) {
      const found = await read(input.id)
      if (!found) throw new Tool.Error(`Result '${input.id}' not found.`)
      opened(context.callID, { id: found.id, offset: input.offset ?? 0, trust: found.trust, total: found.total })
      return found.content
    },
  })
}

/** One page of the checked text, and the line that follows it. */
export function page(content: string, reading: Reading, size: number) {
  const { offset } = reading
  const end = Math.min(offset + size, content.length)
  const text = content.slice(offset, end)
  const lost = reading.total > content.length && end >= content.length ? " The rest was not kept." : ""
  const more = end < content.length ? ` Call again with offset ${end} to read on.` : ` End of result.${lost}`
  const footer =
    offset >= content.length
      ? `[End of result: it holds ${content.length} characters.${lost}]`
      : `[Characters ${offset}-${end} of ${content.length}.${more}]`
  return { text, footer }
}
