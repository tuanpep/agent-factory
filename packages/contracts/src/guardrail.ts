export * as Guardrail from "./guardrail"

import { z } from "zod"

import { JsonSchema } from "./json-schema"

/** Where a guardrail sees content: the task, a tool's arguments or output, the final reply, or a memory write. */
export const Stage = z.enum(["input", "tool.input", "tool.output", "output", "memory.write"])
export type Stage = z.infer<typeof Stage>

export const STAGES = Stage.options

/** What a guardrail does when its check fails unexpectedly; `block` refuses the guarded content, `trip` ends the run. */
export const OnError = z.enum(["allow", "block", "trip"])
export type OnError = z.infer<typeof OnError>

const stages = z
  .array(Stage)
  .min(1)
  .default([...STAGES])
const reason = z.string().trim().max(500).optional()
const onError = OnError.default("block")

/** A regular expression source that JavaScript can compile. */
const regexSource = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => {
    try {
      new RegExp(value)
      return true
    } catch {
      return false
    }
  }, "Use a valid regular expression")

/** Regex patterns or literal words matched in text; either blocks the content or redacts each match. */
export const PatternSpec = z
  .object({
    type: z.literal("pattern"),
    action: z.enum(["block", "redact"]).default("block"),
    regex: z.array(regexSource).max(100).default([]),
    words: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
    /** When true, patterns and words match case sensitively. */
    caseSensitive: z.boolean().default(false),
    stages,
    onError,
    reason,
  })
  .superRefine((spec, ctx) => {
    if (spec.regex.length === 0 && spec.words.length === 0)
      ctx.addIssue({ code: "custom", path: ["regex"], message: "Add at least one regex or word" })
  })
export type PatternSpec = z.infer<typeof PatternSpec>

/** Personal data categories a PII guardrail detects. */
export const PiiType = z.enum(["email", "phone", "card", "iban", "national_id"])
export type PiiType = z.infer<typeof PiiType>

/**
 * Personal data detection: email, phone, card numbers validated with Luhn, IBAN and national IDs (US SSN and UK
 * National Insurance number). `redact` replaces a match with `***`, `mask` keeps a short unmasked hint, `block`
 * refuses the content.
 */
export const PiiSpec = z.object({
  type: z.literal("pii"),
  action: z.enum(["redact", "mask", "block"]).default("redact"),
  types: z
    .array(PiiType)
    .min(1)
    .default([...PiiType.options]),
  stages,
  onError,
  reason,
})
export type PiiSpec = z.infer<typeof PiiSpec>

/** Secret key formats a secrets guardrail detects in addition to known secret values. */
export const SecretFormat = z.enum(["sk", "aws", "jwt", "private_key"])
export type SecretFormat = z.infer<typeof SecretFormat>

/**
 * Secret detection: known secret values (including URL-encoded forms) and key formats such as `sk-`, AWS `AKIA`,
 * JWTs and private-key blocks. Known values always participate.
 */
export const SecretsSpec = z.object({
  type: z.literal("secrets"),
  action: z.enum(["block", "redact"]).default("redact"),
  formats: z
    .array(SecretFormat)
    .min(1)
    .default([...SecretFormat.options]),
  stages,
  onError,
  reason,
})
export type SecretsSpec = z.infer<typeof SecretsSpec>

/** Final output must parse as JSON and validate against this JSON Schema. */
export const SchemaSpec = z.object({
  type: z.literal("schema"),
  schema: JsonSchema.Info,
  onError,
  reason,
})
export type SchemaSpec = z.infer<typeof SchemaSpec>

/** A guardrail as registry data, discriminated by `type`. */
export const Spec = z.discriminatedUnion("type", [PatternSpec, PiiSpec, SecretsSpec, SchemaSpec])
export type Spec = z.infer<typeof Spec>

/** One non-allow result the test bench reports, matching the guardrail event shape. */
export const Finding = z.object({
  stage: Stage,
  guardrailID: z.string(),
  version: z.number().int().positive(),
  action: z.enum(["redact", "block", "trip"]),
  reason: z.string(),
})
export type Finding = z.infer<typeof Finding>

/** One test-bench evaluation of a saved guardrail against sample content. */
export const TestInput = z.object({
  content: z.string(),
  stage: Stage.default("output"),
})
export type TestInput = z.infer<typeof TestInput>

export const TestResult = z.object({
  action: z.enum(["allow", "redact", "block", "trip"]),
  content: z.string(),
  findings: z.array(Finding),
})
export type TestResult = z.infer<typeof TestResult>
