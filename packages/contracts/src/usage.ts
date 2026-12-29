export * as Usage from "./usage"

import { z } from "zod"

import { Run } from "./run"
import { TokenUsage } from "./token-usage"

/** What `GET /api/usage` groups runs by. */
export const GroupBy = z.enum(["user", "agent", "model"])
export type GroupBy = z.infer<typeof GroupBy>

export const Query = z.object({
  groupBy: GroupBy.default("agent"),
  /** Only count runs started from this origin. */
  origin: Run.OriginKind.optional(),
  workspaceID: z.string().optional(),
})
export type Query = z.infer<typeof Query>

/** One grouped row: the user ID, agent ID or model name, its run count and summed usage. */
export const Row = z.object({
  key: z.string(),
  /** Display name when known, such as the agent's name on the latest run. */
  label: z.string().optional(),
  runs: z.number().int().nonnegative(),
  usage: TokenUsage.Info,
})
export type Row = z.infer<typeof Row>

export const Report = z.object({
  groupBy: GroupBy,
  rows: z.array(Row),
  totals: TokenUsage.Info,
  generatedAt: z.string(),
})
export type Report = z.infer<typeof Report>
