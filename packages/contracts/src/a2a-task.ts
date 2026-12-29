export * as A2aTask from "./a2a-task"

import { z } from "zod"

/**
 * What a waiting A2A task asks for, sent as the data part of its status message beside the text a person reads. Every
 * value in it is redacted, and none is a credential.
 */
export const Pending = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("approval"),
    requestID: z.string(),
    tool: z.string(),
    resources: z.array(z.string()),
    arguments: z.string(),
    expiresAt: z.string(),
    /** False when this caller may only decline: a person approves in Chat. */
    canApprove: z.boolean(),
    /** Where a person can see the request in Chat, when the server knows Chat's address. */
    url: z.string().optional(),
  }),
  z.object({
    type: z.literal("connection"),
    requestID: z.string(),
    tool: z.string(),
    toolbox: z.string(),
    expiresAt: z.string(),
    /** The page a person opens to connect the account. Credentials are entered there, never sent in a message. */
    url: z.string().optional(),
  }),
])
export type Pending = z.infer<typeof Pending>

/**
 * The data part that decides a waiting request. It names the request, so it decides that one and no other. A request is
 * approved for one call only, and a connection can only be declined. The exact text `approve <requestID>` or
 * `reject <requestID>` says the same.
 */
export const Reply = z.discriminatedUnion("decision", [
  z.strictObject({
    requestID: z.string().min(1),
    decision: z.literal("approve"),
    /** Arguments to use instead. A call they change is asked about again. */
    arguments: z.string().min(1).max(100_000).optional(),
  }),
  z.strictObject({
    requestID: z.string().min(1),
    decision: z.literal("reject"),
    message: z.string().trim().min(1).max(1000).optional(),
  }),
])
export type Reply = z.infer<typeof Reply>
