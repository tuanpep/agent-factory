export * as Provider from "./provider"

import { z } from "zod"

import { Id } from "./id"
import { Secret } from "./secret"

/** `openai` is any Chat Completions compatible API; `anthropic` is the Messages API. One adapter each. */
export const Type = z.enum(["openai", "anthropic"])
export type Type = z.infer<typeof Type>

/** A model of one provider, as agents and settings refer to it. */
export const ModelRef = z.object({ provider: Id.Provider, id: z.string().min(1) })
export type ModelRef = z.infer<typeof ModelRef>

export const Model = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  maxTokens: z.number().int().positive().optional(),
  enabled: z.boolean().default(true),
})
export type Model = z.infer<typeof Model>

export const Info = z.object({
  id: Id.Provider,
  /** Unique, shown in pickers. */
  name: z.string().trim().min(1).max(80),
  type: Type,
  /** Null: the official endpoint of the type. */
  baseURL: z.url().nullable().default(null),
  /** Null for local servers that need no key. */
  key: Secret.Ref.nullable().default(null),
  /** Extra headers. Values may use `${secret:NAME}`. */
  headers: z.record(z.string(), Secret.Template).default({}),
  models: z.array(Model).default([]),
  /** Unset fields fall back to the settings. */
  retry: z
    .object({
      attempts: z.number().int().nonnegative().optional(),
      baseMs: z.number().int().positive().optional(),
      maxMs: z.number().int().positive().optional(),
    })
    .default({}),
  /** Off for gateways that reject `stream_options`. */
  streaming: z.boolean().default(true),
  /** Off for gateways that reject strict tool schemas. */
  strictTools: z.boolean().default(true),
  enabled: z.boolean().default(true),
})
export type Info = z.infer<typeof Info>

/** Create or replace. `apiKey` is write-only: the server stores it as a secret and keeps only the reference. */
export const Input = Info.omit({ id: true }).extend({ apiKey: z.string().min(1).optional() })
export type Input = z.infer<typeof Input>

export const TestInput = z.object({ model: z.string().min(1) })
export type TestInput = z.infer<typeof TestInput>

/** One tiny request: latency, or the provider's error mapped to a reason. */
export const TestResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), latencyMs: z.number().nonnegative() }),
  z.object({ ok: z.literal(false), reason: z.string(), message: z.string() }),
])
export type TestResult = z.infer<typeof TestResult>

/** The provider's own model list, for the admin to tick. */
export const FetchedModels = z.object({ models: z.array(z.object({ id: z.string() })) })
export type FetchedModels = z.infer<typeof FetchedModels>
