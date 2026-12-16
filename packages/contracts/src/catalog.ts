export * as Catalog from "./catalog"

import { z } from "zod"

import { JsonSchema } from "./json-schema"
import { Permission } from "./permission"
import { Toolbox } from "./toolbox"

/** A tool pack and the schema of its options. */
export const Pack = z.object({
  name: z.string(),
  description: z.string(),
  tools: z.array(z.string()),
  options: JsonSchema.Info,
  defaults: z.record(z.string(), z.unknown()),
})
export type Pack = z.infer<typeof Pack>

/** One compiled, model-facing tool with provenance and the permission rules that match it. */
export const Tool = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  strict: z.boolean(),
  source: z.object({
    type: z.literal("toolbox"),
    toolboxID: z.string(),
    toolboxVersion: z.number().int().positive(),
    toolboxName: z.string(),
    sourceID: z.string(),
  }),
  risk: Toolbox.Risk,
  pin: Toolbox.ToolPin,
  permission: z.object({
    default: Permission.Action,
    patterns: z.array(
      z.object({
        tool: z.string(),
        pattern: z.string(),
        action: Permission.Action,
      }),
    ),
  }),
})
export type Tool = z.infer<typeof Tool>
