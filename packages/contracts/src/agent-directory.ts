export * as AgentDirectory from "./agent-directory"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { Id } from "./id"

/** One agent a person may open from the directory. Tool names stay off the card when the person cannot open that tool. */
export const Card = z.object({
  id: Id.Agent,
  name: z.string(),
  purpose: z.string(),
  description: z.string(),
  ownerName: z.string().nullable(),
  lastReviewedAt: z.string().nullable(),
  category: z.string(),
  reads: z.array(z.string()),
  changes: z.array(z.string()),
  connections: z.array(z.string()),
  examples: z.array(z.string()),
  actsAs: AgentRecord.ActsAs,
  featured: z.boolean(),
  /** Present when the agent acts as itself and may see more than the person can see alone. */
  accessNote: z.string().nullable(),
  /** False when the person may see the card and not run the agent. */
  usable: z.boolean(),
  /** Open request this person already sent, if any. Never names a private toolbox. */
  openRequestID: z.string().nullable(),
  /** True when this person can ask for a grant, a tool, or a knowledge base the agent needs. */
  canRequest: z.boolean(),
})
export type Card = z.infer<typeof Card>
