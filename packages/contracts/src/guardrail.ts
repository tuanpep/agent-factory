export * as Guardrail from "./guardrail"

import { z } from "zod"

import { Id } from "./id"
import { JsonSchema } from "./json-schema"
import { Secret } from "./secret"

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
 * Personal data detection: email, phone, card numbers validated with Luhn, IBAN and national IDs (US, UK and Vietnam;
 * see `NATIONAL_IDS` in the engine). `redact` replaces a match with `***`, `mask` keeps a short unmasked hint, `block`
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

/**
 * An LLM judge called through the Model port using a Studio model provider. The rubric prompt describes what to
 * reject, such as jailbreak and injection attempts, denied topics or failure to follow the task.
 */
export const ClassifierSpec = z.object({
  type: z.literal("classifier"),
  /** Studio-managed model provider that runs the judge. */
  provider: Id.Provider,
  /** Model from the provider; unset uses the provider's first model. */
  model: z.string().trim().min(1).max(200, "Use a model name of at most 200 characters").optional(),
  rubric: z
    .string()
    .trim()
    .min(1, "Write the rubric the judge applies")
    .max(8000, "Use a rubric of at most 8000 characters"),
  stages,
  onError,
  reason,
})
export type ClassifierSpec = z.infer<typeof ClassifierSpec>

/** An endpoint URL: http or https with a host, no embedded credentials and no fragment. Query parameters are allowed. */
const httpUrl = z
  .string()
  .trim()
  .max(2048, "Use an endpoint URL of at most 2048 characters")
  .refine((value) => {
    if (value.includes("#")) return false
    try {
      const url = new URL(value)
      return (
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.host.length > 0 &&
        url.username === "" &&
        url.password === ""
      )
    } catch {
      return false
    }
  }, "Use an http or https URL with a host and no credentials or fragment")

/** A JSON pointer, such as `/content` or `/userPromptAnalysis/attackDetected`. */
const jsonPointer = z.string().min(1).max(500).regex(/^\//, "Use a JSON pointer such as /content")

/** Secret reference and header placement for an HTTP guardrail; the value is resolved at request time. */
export const HttpCredential = z.object({
  secret: Secret.Name,
  header: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]+$/, "Use an HTTP header name such as Authorization")
    .default("Authorization"),
  prefix: z.string().max(100).default("Bearer "),
})
export type HttpCredential = z.infer<typeof HttpCredential>

/** How the subject is placed in the JSON request body: a pointer into a cloned template receives the text. */
export const HttpBody = z.object({
  template: z.record(z.string(), z.unknown()).default({}),
  pointer: jsonPointer.default("/content"),
})
export type HttpBody = z.infer<typeof HttpBody>

/** How an HTTP reply's JSON body maps to a verdict: a blocked value fails, any other value allows. */
export const HttpVerdict = z.object({
  pointer: jsonPointer,
  block: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1, "List at least one blocked value"),
  /** Optional JSON pointer to a reason string in the reply. */
  reasonPointer: jsonPointer.optional(),
})
export type HttpVerdict = z.infer<typeof HttpVerdict>

/**
 * Posts the subject to an operator-configured HTTP endpoint (for example Bedrock ApplyGuardrail, Azure Prompt
 * Shields, Model Armor or a Llama Guard proxy) through the shared egress-inspecting transport and maps the JSON reply
 * to a verdict. Credentials are secret references, never stored in the spec.
 */
export const HttpSpec = z.object({
  type: z.literal("http"),
  url: httpUrl,
  credential: HttpCredential.optional(),
  request: HttpBody.prefault({}),
  verdict: HttpVerdict,
  stages,
  onError,
  reason,
})
export type HttpSpec = z.infer<typeof HttpSpec>

/** A guardrail as registry data, discriminated by `type`. */
export const Spec = z.discriminatedUnion("type", [
  PatternSpec,
  PiiSpec,
  SecretsSpec,
  SchemaSpec,
  ClassifierSpec,
  HttpSpec,
])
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
