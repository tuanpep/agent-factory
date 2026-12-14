export * as HttpTool from "./http-tool"

import { z } from "zod"

import { Id } from "./id"
import { JsonSchema } from "./json-schema"
import { Secret } from "./secret"

export const Method = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"])
export type Method = z.infer<typeof Method>

/** A tool defined as one HTTP call, run by a generic executor. Templates may use arguments and `${secret:NAME}`. */
export const Info = z.object({
  id: Id.HttpTool,
  /** Unique, and the name the model calls. */
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, "Use lower case letters, digits and _, starting with a letter"),
  description: z.string().trim().min(1),
  /** JSON Schema of the arguments. */
  parameters: JsonSchema.Info.default({ type: "object", properties: {} }),
  method: Method.default("GET"),
  url: z.string().min(1),
  headers: z.record(z.string(), Secret.Template).default({}),
  body: z.string().nullable().default(null),
  readOnly: z.boolean().default(false),
  /** The response is cut to this many characters. */
  maxResponseChars: z.number().int().positive().default(16000),
  /** Hosts allowed even when private or loopback. Empty: the egress guard decides. */
  allowHosts: z.array(z.string().min(1)).default([]),
  enabled: z.boolean().default(true),
})
export type Info = z.infer<typeof Info>

export const Input = Info.omit({ id: true })
export type Input = z.infer<typeof Input>

/** `POST /http-tools/:id/try`: one call with sample arguments. */
export const TryInput = z.object({ arguments: z.record(z.string(), z.unknown()).default({}) })
export type TryInput = z.infer<typeof TryInput>

export const TryResult = z.object({
  status: z.number().int().nullable(),
  body: z.string(),
  truncated: z.boolean(),
  error: z.string().optional(),
  durationMs: z.number().nonnegative(),
})
export type TryResult = z.infer<typeof TryResult>
