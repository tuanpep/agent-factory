export * as ModelChoice from "./model-choice"

import { z } from "zod"

import { Id } from "./id"

/** Where a run can be started from. `Run.OriginKind` is this list; it lives here so routing can name it. */
export const ORIGINS = ["chat", "api", "mcp", "a2a", "cron", "webhook", "agent_key"] as const

/** A stable author-chosen ID: of a routing rule, a model profile or a user's region. */
export const Slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)
export type Slug = z.infer<typeof Slug>

/**
 * What a rule may look at: the run user's role and region as the server holds them, where the run started, or one
 * declared public input. Nothing a person writes in a message is ever a `user.` or `run.` value.
 */
export const Field = z
  .string()
  .regex(
    /^(user\.region|user\.role|run\.origin|input\.[A-Za-z0-9_-]{1,100})$/,
    "Use user.region, user.role, run.origin or input.<declared input>",
  )
export type Field = z.infer<typeof Field>

/** True when the field's value is one of `in`. */
export const Predicate = z.strictObject({
  field: Field,
  in: z
    .array(z.union([z.string().max(200), z.number(), z.boolean()]))
    .min(1, "List at least one value")
    .max(50),
})
export type Predicate = z.infer<typeof Predicate>

/** A backup model, tried in order when the selected model cannot answer. */
export const Fallback = z.strictObject({
  provider: Id.Provider,
  model: z.string().trim().min(1, "Use a model name").max(200, "Use a model name of at most 200 characters"),
})
export type Fallback = z.infer<typeof Fallback>

/**
 * A model an admin approved for routing rules to select, held in the platform settings. Removing it, or dropping a
 * model from it, revokes that model: runs that selected it are refused, never moved to another one.
 */
export const Profile = z.strictObject({
  id: Slug,
  provider: Id.Provider,
  model: Fallback.shape.model,
  fallbacks: z.array(Fallback).max(3, "Add at most 3 fallback models").default([]),
})
export type Profile = z.infer<typeof Profile>
