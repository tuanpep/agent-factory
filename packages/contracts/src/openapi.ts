export * as OpenApi from "./openapi"

import { z } from "zod"

import { Toolbox } from "./toolbox"

/** Import an OpenAPI 3.x JSON document into an existing toolbox draft. Omitting `operations` previews without writing. */
export const Input = z.object({
  document: z.unknown(),
  /** Candidate keys ("METHOD /path") to add to the draft; omitted lists candidates without changing the draft. */
  operations: z.array(z.string().min(1)).optional(),
  expectedDraftVersion: z.number().int().positive().optional(),
})
export type Input = z.infer<typeof Input>

export const Candidate = z.object({
  /** `${METHOD} ${path}`, unique in the document. */
  key: z.string(),
  /** Suggested valid operation name. */
  name: z.string(),
  description: z.string(),
  method: z.string(),
  path: z.string(),
  risk: Toolbox.Risk,
  category: z.string().nullable(),
  compatible: z.boolean(),
  warnings: z.array(Toolbox.FieldError),
  /** Shaped candidate when compatible. */
  operation: Toolbox.HttpOperation.nullable(),
})
export type Candidate = z.infer<typeof Candidate>

export const DocumentInfo = z.object({
  title: z.string(),
  version: z.string(),
  baseUrl: z.string().nullable(),
})
export type DocumentInfo = z.infer<typeof DocumentInfo>

export const Result = z.object({
  detail: Toolbox.Detail,
  info: DocumentInfo,
  operations: z.array(Candidate),
  warnings: z.array(Toolbox.FieldError),
  imported: z.array(z.string()),
})
export type Result = z.infer<typeof Result>
