export * as Integration from "./integration"

import { z } from "zod"

import { Id } from "./id"
import { Run } from "./run"

/**
 * An integration binding lets one external caller (an agent API key or a trigger) start one published agent version
 * and read back its own runs. Nothing is bound by default. Once a caller has had a binding it is governed by
 * bindings for good: revoking the binding leaves it with no access, not with the access it had before.
 */

/** Header that carries the caller's request identity on `POST /api/runs` and the webhook route. */
export const REQUEST_ID_HEADER = "Idempotency-Key"

export const RequestID = z
  .string()
  .regex(/^[A-Za-z0-9._:~-]{1,200}$/, "Use 1 to 200 letters, digits or . _ : ~ - as the request ID")

/** `start` runs the agent, `status` reads how a run stands, `outcome` reads what it produced. */
export const Operation = z.enum(["start", "status", "outcome"])
export type Operation = z.infer<typeof Operation>

export const Caller = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent_key"), keyID: Id.AgentKey }),
  z.object({ kind: z.literal("trigger"), triggerID: Id.Trigger }),
])
export type Caller = z.infer<typeof Caller>

export const BindingInput = z.object({
  /** For display only: bindings are told apart by ID. */
  name: z.string().trim().min(1).max(100),
  caller: Caller,
  /** The approved published version. Publishing or promoting another one changes nothing for this caller. */
  version: z.number().int().positive(),
  operations: z
    .array(Operation)
    .min(1)
    .default([...Operation.options])
    .transform((operations) => [...new Set(operations)]),
})
export type BindingInput = z.input<typeof BindingInput>

export const Binding = z.object({
  id: Id.Binding,
  agentID: Id.Agent,
  name: z.string(),
  caller: Caller,
  version: z.number().int().positive(),
  operations: z.array(Operation),
  createdBy: Id.User,
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
})
export type Binding = z.infer<typeof Binding>

/** A write a run made, by reference: never its arguments or what the service answered. */
export const WriteRef = z.object({
  effectID: z.string(),
  /** The run that made it, which may be one the bound run delegated to. */
  runID: z.string(),
  tool: z.string(),
  state: Run.WriteState,
  reconciliation: Run.Reconciliation.pick({ outcome: true, reference: true, url: true }).optional(),
})
export type WriteRef = z.infer<typeof WriteRef>

export const ArtifactRef = z.object({
  id: z.string(),
  filename: z.string(),
  mediaType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
})
export type ArtifactRef = z.infer<typeof ArtifactRef>

export const Outcome = z.object({
  /** The result that passed the version's declared output schema, only for a completed run. */
  output: z.object({ value: z.unknown(), schemaDigest: z.string() }).optional(),
  writes: z.array(WriteRef),
  artifacts: z.array(ArtifactRef),
})
export type Outcome = z.infer<typeof Outcome>

/** What a bound caller learns about the run one of its own requests started. */
export const Status = z.object({
  requestID: z.string(),
  bindingID: Id.Binding,
  runID: z.string(),
  agentID: z.string(),
  /** The published version that ran. */
  version: z.number().int().positive().optional(),
  status: Run.Info.shape.status,
  stopReason: Run.Info.shape.stopReason,
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  /** A write may or may not have happened, or happened without its answer: do not treat the work as open to repeat. */
  unresolved: z.boolean(),
  /** Present only when the binding allows `outcome`. */
  outcome: Outcome.optional(),
})
export type Status = z.infer<typeof Status>
