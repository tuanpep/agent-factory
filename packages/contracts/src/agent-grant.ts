export * as AgentGrant from "./agent-grant"

import { z } from "zod"

import { Id } from "./id"

/** Who a grant lets run the agent. A grant never lets them edit it. */
export const Audience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("everyone") }),
  z.object({ kind: z.literal("team"), teamID: Id.Team }),
  z.object({ kind: z.literal("person"), userID: Id.User }),
])
export type Audience = z.output<typeof Audience>

export const Info = z.object({
  id: Id.AgentGrant,
  agentID: Id.Agent,
  audience: Audience,
  /** Who granted it. Null when the upgrade or a new agent added the everyone grant. */
  grantedBy: Id.User.nullable(),
  /** When the grant stops letting anyone run the agent. Null when it does not end. */
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
})
export type Info = z.output<typeof Info>

export const Input = z.object({
  audience: Audience,
  expiresAt: z.string().datetime().nullable().optional(),
})
export type Input = z.output<typeof Input>
