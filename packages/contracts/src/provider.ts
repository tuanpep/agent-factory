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

/** A Studio-managed model provider. The API key is write-only and never part of this shape. */
export const Info = z.object({
  id: Id.Provider,
  name,
  model,
  baseUrl: baseUrl.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** Create or replace a provider's display settings. */
export const Input = z.object({
  name,
  model,
  baseUrl: baseUrl.optional(),
})
export type Input = z.infer<typeof Input>

/** Creating a provider needs its API key; updating may omit it to keep the stored key. */
export const CreateInput = Input.extend({ apiKey: Secret.PutInput.shape.value })
export type CreateInput = z.infer<typeof CreateInput>

export const UpdateInput = Input.extend({ apiKey: Secret.PutInput.shape.value.optional() })
export type UpdateInput = z.infer<typeof UpdateInput>

/** One problem in a provider, at a path such as `["apiKey"]`. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>
