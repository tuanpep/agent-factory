export * as AgentTemplate from "./agent-template"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { AgentSpec } from "./agent-spec"
import { Id } from "./id"
import { Manifest } from "./manifest"

const name = z.string().trim().min(1).max(120)
const department = z.string().trim().min(1).max(60)
const description = z.string().trim().max(500)

/** Save an agent's draft as a template for a department. */
export const CreateInput = z.strictObject({
  agentID: Id.Agent,
  department,
  name,
  description: description.default(""),
})
export type CreateInput = z.input<typeof CreateInput>

/** A template as stored. The manifest holds names only and never leaves the server. */
export const Record = z.object({
  id: Id.AgentTemplate,
  department,
  name,
  description,
  manifest: Manifest.AgentInfo,
  author: z.string(),
  createdAt: z.string(),
})
export type Record = z.infer<typeof Record>

/** A template as listed. It names no toolbox, model or part. */
export const Info = z.object({
  id: Id.AgentTemplate,
  department: z.string(),
  name: z.string(),
  description: z.string(),
  createdAt: z.string(),
  /** False when it uses a toolbox the person listing it cannot use. */
  usable: z.boolean(),
})
export type Info = z.infer<typeof Info>

/** Start a new draft agent from a template. */
export const DraftInput = z.strictObject({ name: AgentSpec.Name, ...AgentRecord.CreateFields.shape })
export type DraftInput = z.infer<typeof DraftInput>
