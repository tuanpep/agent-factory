export * as Memory from "./memory"

import { z } from "zod"

import { Id } from "./id"

/** How long-term memories are scoped for one agent run. */
export const Scope = z.enum(["user", "user_agent", "none"])
export type Scope = z.infer<typeof Scope>

/** Per-agent memory settings. `readOnly` keeps existing memories readable but disables save and forget. */
export const Settings = z.object({
  scope: Scope.default("user_agent"),
  readOnly: z.boolean().optional(),
})
export type Settings = z.infer<typeof Settings>

export const DEFAULT_SETTINGS: Settings = { scope: "user_agent" }

/** Core memory tool names. They are fixed because permission rules key on them. */
export const TOOL_NAMES = {
  save: "memory_save",
  search: "memory_search",
  forget: "memory_forget",
} as const

export const TOOLS: readonly string[] = [TOOL_NAMES.save, TOOL_NAMES.search, TOOL_NAMES.forget]

/** One stored memory. Namespace is `user:<id>`, `user:<id>/agent:<id>` or `agent:<id>`. */
export const Info = z.object({
  id: Id.Memory,
  namespace: z.string().min(1).max(200),
  text: z.string().min(1).max(500),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** The namespace for an agent run, or undefined when memory is disabled or has no valid owner. */
export function namespace(settings: Settings, ids: { userID?: string; agentID?: string }) {
  if (settings.scope === "none") return undefined
  if (settings.scope === "user") return ids.userID ? `user:${ids.userID}` : undefined
  if (ids.userID && ids.agentID) return `user:${ids.userID}/agent:${ids.agentID}`
  return ids.agentID ? `agent:${ids.agentID}` : undefined
}

/** Whether a namespace belongs to this user's memory (shared with agents or per agent). */
export function ownedNamespace(namespace: string, userID: string) {
  return namespace === `user:${userID}` || namespace.startsWith(`user:${userID}/`)
}
