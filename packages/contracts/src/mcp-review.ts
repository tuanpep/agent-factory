export * as McpReview from "./mcp-review"

import { z } from "zod"

import { Id } from "./id"
import { Toolbox } from "./toolbox"

/**
 * `approved`: the baseline definition is current. `changed`: discovery differs from the baseline.
 * `pending`: a tool first seen on an existing server, or a name collision, awaiting operator review.
 */
export const State = z.enum(["approved", "changed", "pending"])
export type State = z.infer<typeof State>

/**
 * One discovered MCP tool definition and its approved baseline. A changed record keeps the baseline that existing
 * pins use, while `current` holds the newly discovered definition until an operator accepts it.
 */
export const Record = z.object({
  serverID: Id.McpServer,
  serverName: z.string(),
  toolName: z.string(),
  remoteName: z.string(),
  state: State,
  baseline: Toolbox.Definition,
  current: Toolbox.Definition,
  baselineHash: z.string(),
  currentHash: z.string(),
  changedAt: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  note: z.string().nullable(),
})
export type Record = z.infer<typeof Record>

export const AcceptInput = z.object({
  note: z.string().trim().max(500).optional(),
})
export type AcceptInput = z.infer<typeof AcceptInput>
