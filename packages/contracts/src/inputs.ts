export * as Inputs from "./inputs"

import { z } from "zod"

import { JsonSchema } from "./json-schema"

const ACCEPT = /^[A-Za-z0-9!#$&^_.+*/-]+$/

/** Files a declared run input accepts: media type patterns such as `text/csv` or extensions such as `.pdf`. */
export const Files = z
  .strictObject({
    accept: z
      .array(
        z
          .string()
          .trim()
          .min(1, "Add an accepted media type or extension")
          .max(200, "Use at most 200 characters")
          .regex(ACCEPT, "Use a media type such as text/csv or an extension such as .csv"),
      )
      .min(1, "Accept at least one file type")
      .max(50, "List at most 50 accepted file types")
      .refine(
        (values) => new Set(values.map((value) => value.toLowerCase())).size === values.length,
        "List each accepted type once",
      ),
    min: z.number().int().nonnegative().optional(),
    max: z.number().int().positive().optional(),
    /** Shown to callers so they know what files to attach. */
    description: z.string().trim().max(500).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.min !== undefined && value.max !== undefined && value.min > value.max)
      ctx.addIssue({ code: "custom", path: ["min"], message: "min cannot be greater than max" })
  })
export type Files = z.infer<typeof Files>

/** What a run takes in: a JSON Schema for the task's fields and/or the files it accepts. */
export const Spec = z.strictObject({
  schema: JsonSchema.Info.optional(),
  files: Files.optional(),
})
export type Spec = z.infer<typeof Spec>

/** The field kinds a browser form can render from a JSON Schema property. */
export type FieldKind = "string" | "enum" | "number" | "integer" | "boolean" | "multi" | "json"

export interface FieldOption {
  /** The option as a string, for a Mantine select control. */
  value: string
  label: string
  /** The original enum value, kept for the submitted input. */
  raw: unknown
}

/** One declared input field, shaped for a browser form. */
export interface FormField {
  name: string
  kind: FieldKind
  label: string
  description?: string
  required: boolean
  /** Set for a string field with `format: "date"`. */
  format?: string
  /** Present for `enum` and `multi` fields. */
  options?: FieldOption[]
  defaultValue?: unknown
}

function scalarOptions(values: unknown): FieldOption[] | undefined {
  if (!Array.isArray(values)) return undefined
  const kept = values.filter(
    (value) => typeof value === "string" || typeof value === "number" || typeof value === "boolean",
  )
  return kept.map((value) => ({ value: String(value), label: String(value), raw: value }))
}

function defaultOf(value: unknown) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : undefined
}

/** Reads the top-level object properties of a JSON Schema into form fields; unknown shapes stay `json`. */
export function formFields(schema: Record<string, unknown> | undefined): FormField[] {
  if (!schema || schema.type !== "object") return []
  const properties = schema.properties
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return []
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.filter((value): value is string => typeof value === "string") : [],
  )
  return Object.entries(properties as Record<string, unknown>).map(([name, raw]) => {
    const property = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    const label = typeof property.title === "string" && property.title.trim() ? property.title : name
    const description =
      typeof property.description === "string" && property.description.trim() ? property.description : undefined
    const rawType = property.type
    const type = Array.isArray(rawType)
      ? rawType.find((value) => typeof value === "string" && value !== "null")
      : rawType
    const defaultValue = defaultOf(property.default)
    const base = {
      name,
      label,
      required: required.has(name),
      ...(description === undefined ? {} : { description }),
      ...(defaultValue === undefined ? {} : { defaultValue }),
    }
    const items =
      property.items && typeof property.items === "object" && !Array.isArray(property.items)
        ? (property.items as Record<string, unknown>)
        : undefined
    const itemOptions = scalarOptions(items?.enum)
    const enumOptions = scalarOptions(property.enum)
    if (type === "array" && itemOptions) return { ...base, kind: "multi" as const, options: itemOptions }
    if (enumOptions) return { ...base, kind: "enum" as const, options: enumOptions }
    if (type === "boolean") return { ...base, kind: "boolean" as const }
    if (type === "number") return { ...base, kind: "number" as const }
    if (type === "integer") return { ...base, kind: "integer" as const }
    if (type === "string")
      return {
        ...base,
        kind: "string" as const,
        ...(property.format === "date" ? { format: "date" } : {}),
      }
    return { ...base, kind: "json" as const }
  })
}

/** Names of required fields the form has not filled yet. */
export function missingRequired(fields: readonly FormField[], values: Record<string, unknown>): string[] {
  return fields
    .filter((field) => field.required)
    .filter((field) => {
      const value = values[field.name] ?? field.defaultValue
      if (field.kind === "boolean") return false
      if (field.kind === "multi") return !Array.isArray(value) || value.length === 0
      return value === undefined || value === ""
    })
    .map((field) => field.name)
}

/** The run input object from form values, including declared defaults and a required false boolean. */
export function collect(fields: readonly FormField[], values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const field of fields) {
    const value = values[field.name]
    if (value !== undefined) {
      result[field.name] = value
      continue
    }
    if (field.defaultValue !== undefined) result[field.name] = field.defaultValue
    else if (field.kind === "boolean" && field.required) result[field.name] = false
  }
  return result
}
