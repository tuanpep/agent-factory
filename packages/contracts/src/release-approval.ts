export * as ReleaseApproval from "./release-approval"

import { z } from "zod"

/**
 * Why a version of a shared agent or toolbox stops running, or stops being usable for a rollback, once governance is
 * enforced.
 */
export const Reason = z.enum(["unapproved", "before-governance", "republish"])
export type Reason = z.infer<typeof Reason>

export const Stopped = z.object({
  kind: z.enum(["agent", "toolbox"]),
  id: z.string(),
  name: z.string(),
  version: z.number().int().positive(),
  /** Labels that point at this version, `published` for a toolbox's live version. */
  labels: z.array(z.string()),
  reason: Reason,
  contributors: z.array(z.string()),
  /** People with the approver duty who did not build or change it. Zero means nobody can release it. */
  eligibleApprovers: z.number().int().nonnegative(),
})
export type Stopped = z.infer<typeof Stopped>

/** Everything that would stop, listed before governance is enforced. */
export const Observation = z.object({
  mode: z.enum(["observe", "enforce"]),
  /** Enabled people with the approver duty. Fewer than two cannot release their own work. */
  approvers: z.number().int().nonnegative(),
  items: z.array(Stopped),
})
export type Observation = z.infer<typeof Observation>
