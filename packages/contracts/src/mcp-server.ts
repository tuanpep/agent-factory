export * as McpServer from "./mcp-server"

import { z } from "zod"

import { Id } from "./id"
import { Secret } from "./secret"

/** Values in `env`, `headers` and `args` may use `${secret:NAME}`. */
export const Stdio = z.object({
  type: z.literal("stdio"),
  command: z.string().min(1),
  args: z.array(Secret.Template).default([]),
  env: z.record(z.string(), Secret.Template).default({}),
})
export type Stdio = z.infer<typeof Stdio>

export const Http = z.object({
  type: z.literal("http"),
  url: z.url(),
  headers: z.record(z.string(), Secret.Template).default({}),
})
export type Http = z.infer<typeof Http>

export const Transport = z.discriminatedUnion("type", [Stdio, Http])
export type Transport = z.infer<typeof Transport>

export const Info = z.object({
  id: Id.McpServer,
  /** Unique. Its tools are named `<name>_<tool>`. */
  name: z.string().regex(/^[a-z0-9_-]+$/i, "Use letters, digits, - and _"),
  transport: Transport,
  enabled: z.boolean().default(true),
})
export type Info = z.infer<typeof Info>

export const Input = Info.omit({ id: true })
export type Input = z.infer<typeof Input>

/** Live connection state, which is not versioned config. */
export const Status = z.object({
  state: z.enum(["idle", "connecting", "connected", "failed", "disabled"]),
  error: z.string().optional(),
  tools: z.array(z.object({ name: z.string(), description: z.string() })).default([]),
})
export type Status = z.infer<typeof Status>
