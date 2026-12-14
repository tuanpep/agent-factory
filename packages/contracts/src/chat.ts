export * as Chat from "./chat"

import { z } from "zod"

import { TokenUsage } from "./token-usage"

export const Input = z.object({
  text: z.string().trim().min(1, "Send a non-empty message"),
})
export type Input = z.infer<typeof Input>

export const Reply = z.object({
  text: z.string(),
  finishReason: z.string().nullable(),
  usage: TokenUsage.Info.nullable(),
})
export type Reply = z.infer<typeof Reply>
