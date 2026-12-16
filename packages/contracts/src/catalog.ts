export * as Catalog from "./catalog"

import { z } from "zod"

import { JsonSchema } from "./json-schema"
import { McpReview } from "./mcp-review"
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

export const ToolboxSource = z.object({
  type: z.literal("toolbox"),
  toolboxID: z.string(),
  toolboxVersion: z.number().int().positive(),
  toolboxName: z.string(),
  sourceID: z.string(),
})
export const PackSource = z.object({ type: z.literal("pack"), pack: z.string() })
export const McpSource = z.object({
  type: z.literal("mcp"),
  mcpID: z.string(),
  mcpName: z.string(),
  prefix: z.string(),
  remoteName: z.string(),
})
export const Source = z.discriminatedUnion("type", [ToolboxSource, PackSource, McpSource])
export type Source = z.infer<typeof Source>

/** Provenance, definition hash and review state shown for every source kind. */
export const Review = z.object({
  state: McpReview.State,
  baselineHash: z.string().nullable(),
  currentHash: z.string(),
  reviewedAt: z.string().nullable(),
})
export type Review = z.infer<typeof Review>

/** One compiled, model-facing tool with provenance and the permission rules that match it. */
export const Tool = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  strict: z.boolean(),
  source: Source,
  /** Published toolbox version, or null for pack and MCP tools. */
  version: z.number().int().positive().nullable(),
  risk: Toolbox.Risk,
  /** Operation category, the toolbox spec category, "packs" or the MCP item category. */
  category: z.string(),
  pin: Toolbox.ToolPin,
  review: Review,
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

/** Filters for the catalog tool list: free-text tokens and an exact category. */
export const Query = z.object({
  q: z.string().trim().max(200).optional(),
  category: z.string().trim().max(40).optional(),
})
export type Query = z.infer<typeof Query>

export const CategoryCount = z.object({
  name: z.string(),
  count: z.number().int().nonnegative(),
})
export type CategoryCount = z.infer<typeof CategoryCount>
