export * as Pack from "./pack"

import type { z } from "zod"

import type { Tool } from "./tool"

/** A group of tools an agent can take, configured per agent through `options`. */
export interface Info {
  name: string
  /** Shown to the person who picks tools for an agent. */
  description: string
  options: z.ZodType
  /** `options` has already passed the schema. */
  tools(options: unknown): Tool.Info[]
}

export function define<Options>(input: {
  name: string
  description: string
  options: z.ZodType<Options>
  tools: (options: Options) => Tool.Info[]
}): Info {
  return input as Info
}
