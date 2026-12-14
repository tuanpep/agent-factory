export * as Catalog from "./catalog"

import { z } from "zod"

import { Id } from "./id"
import { JsonSchema } from "./json-schema"

/** Where a tool comes from. */
export const Source = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pack"), pack: z.string() }),
  z.object({ kind: z.literal("mcp"), id: Id.McpServer, name: z.string() }),
  z.object({ kind: z.literal("http"), id: Id.HttpTool, name: z.string() }),
])
export type Source = z.infer<typeof Source>

export const Tool = z.object({
  name: z.string(),
  description: z.string(),
  parameters: JsonSchema.Info,
  readOnly: z.boolean(),
  source: Source,
  /** What permission patterns match for this tool, such as "the file names it writes". Null: nothing. */
  resources: z.string().nullable(),
})
export type Tool = z.infer<typeof Tool>

/** A tool pack and the schema of its options, which the builder renders as a form. */
export const Pack = z.object({
  name: z.string(),
  description: z.string(),
  tools: z.array(z.string()),
  options: JsonSchema.Info,
  defaults: z.record(z.string(), z.unknown()),
})
export type Pack = z.infer<typeof Pack>

/** An enabled model of an enabled provider, for the model picker. */
export const Model = z.object({
  provider: Id.Provider,
  providerName: z.string(),
  id: z.string(),
  label: z.string().optional(),
  maxTokens: z.number().int().positive().optional(),
})
export type Model = z.infer<typeof Model>

export const Hook = z.object({
  kind: z.string(),
  description: z.string(),
  options: JsonSchema.Info,
})
export type Hook = z.infer<typeof Hook>

export const Template = z.object({
  name: z.string(),
  description: z.string(),
})
export type Template = z.infer<typeof Template>
