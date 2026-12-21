export * as Provider from "./provider"

import { z } from "zod"

import { Id } from "./id"
import { Secret } from "./secret"

const name = z
  .string()
  .trim()
  .min(1, "Use a model provider name")
  .max(100, "Use a model provider name of at most 100 characters")

const model = z.string().trim().min(1, "Use a model name").max(200, "Use a model name of at most 200 characters")

const models = z
  .array(model)
  .min(1, "Add at least one model")
  .max(100, "Use at most 100 models")
  .refine((values) => new Set(values).size === values.length, "List each model once")

const baseUrl = z
  .string()
  .trim()
  .max(2048, "Use a base URL of at most 2048 characters")
  .refine((value) => {
    if (value.includes("?") || value.includes("#")) return false
    try {
      const url = new URL(value)
      return (
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.host.length > 0 &&
        url.username === "" &&
        url.password === ""
      )
    } catch {
      return false
    }
  }, "Use an http or https URL with a host and no credentials, query or fragment")

/** The wire protocol a model provider speaks. Providers stored before this field are OpenAI-compatible. */
export const Kind = z.enum(["openai-compatible", "anthropic"])
export type Kind = z.infer<typeof Kind>

/** Optional US-dollar prices per million tokens for one model, and its context window. */
export const Price = z.object({
  inputPerMTok: z.number().nonnegative(),
  outputPerMTok: z.number().nonnegative(),
  /** Cached prompt tokens; when unset they are charged at `inputPerMTok`. */
  cachedPerMTok: z.number().nonnegative().optional(),
  /** Prompt tokens written to the provider's cache; when unset they are charged at `inputPerMTok`. */
  cacheWritePerMTok: z.number().nonnegative().optional(),
  /** Prompt tokens the model can take. Agent fallback checks warn when a fallback's is much smaller. */
  contextTokens: z.number().int().positive().optional(),
})
export type Price = z.infer<typeof Price>

/** Model prices keyed by model name; models without an entry are largely unpriced (cost 0). */
const pricing = z.record(z.string().trim().min(1), Price)

/** A Studio-managed model provider; one endpoint and key shared by its models. The API key is write-only. */
export const Info = z.object({
  id: Id.Provider,
  name,
  /** The wire protocol this provider speaks; stored providers without one are OpenAI-compatible. */
  kind: Kind.default("openai-compatible"),
  /** Models this provider's key can call; the first is the default. */
  models,
  baseUrl: baseUrl.optional(),
  /** Optional per-model token prices used for cost tracking and budgets. */
  pricing: pricing.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** A stored provider with its optimistic revision for compare-and-set updates. */
export const Detail = Info.extend({ revision: z.number().int().positive() })
export type Detail = z.infer<typeof Detail>

/** Create or replace a provider's display settings and model list. */
export const Input = z.object({
  name,
  /** Omitted keeps the stored provider's kind; a new provider is OpenAI-compatible. */
  kind: Kind.optional(),
  models,
  baseUrl: baseUrl.optional(),
  pricing: pricing.optional(),
})
export type Input = z.infer<typeof Input>

/** Creating a provider needs its API key; updating may omit it to keep the stored key. */
export const CreateInput = Input.extend({ apiKey: Secret.PutInput.shape.value })
export type CreateInput = z.infer<typeof CreateInput>

export const UpdateInput = Input.extend({
  apiKey: Secret.PutInput.shape.value.optional(),
  revision: z.number().int().positive(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

/** One problem in a provider, at a path such as `["apiKey"]`. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>
