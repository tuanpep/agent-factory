export * as Catalog from "./catalog"

import { z } from "zod"

import { Permission } from "./permission"
import { Toolbox } from "./toolbox"

export const ToolboxSource = z.object({
  type: z.literal("toolbox"),
  toolboxID: z.string(),
  toolboxVersion: z.number().int().positive(),
  toolboxName: z.string(),
  sourceID: z.string(),
})
export const Source = ToolboxSource
export type Source = z.infer<typeof Source>

/** One compiled, model-facing tool with provenance and the permission rules that match it. */
export const Tool = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  strict: z.boolean(),
  source: Source,
  /** Published toolbox version. */
  version: z.number().int().positive(),
  risk: Toolbox.Risk,
  /** Operation category, the toolbox spec category. */
  category: z.string(),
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
  /** Read-only step list of a composite tool, so Studio and policy authors can see what it runs. */
  steps: z
    .array(
      z.object({
        id: z.string(),
        operation: z.string(),
        risk: Toolbox.Risk,
      }),
    )
    .optional(),
})
export type Tool = z.infer<typeof Tool>

/** Filters for the catalog tool list: free-text tokens and an exact category. */
export const Query = z.object({
  q: z.string().trim().max(200).optional(),
  category: z.string().trim().max(40).optional(),
  workspaceID: z.string().optional(),
})
export type Query = z.infer<typeof Query>

export const CategoryCount = z.object({
  name: z.string(),
  count: z.number().int().nonnegative(),
})
export type CategoryCount = z.infer<typeof CategoryCount>
