export * as ToolboxChecks from "./toolbox-checks"

import { Redact } from "@xone/agent/redact"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Tool } from "@xone/agent/tool"
import { Composite } from "@xone/tools/composite"
import { HttpOperation } from "@xone/tools/http-operation"
import { Native } from "@xone/tools/native"
import { z } from "zod"

import { Hash } from "./hash"
import { ToolboxLint } from "./toolbox-lint"

/** A redacted response captured from a live test, used to replay saved checks without calling the live API. */
export interface Fixture {
  operation: string
  arguments: Record<string, unknown>
  status: number
  body: string
  request?: Toolbox.TestRequest
  recordedAt?: string
}

export interface FixtureInput {
  operation: string
  arguments: Record<string, unknown>
  status: number
  body: string
  request?: Toolbox.TestRequest
  recordedAt?: string
}

export interface ConfirmationEntry {
  binding: string
  expiresAt: number
}

export type Confirmations = Map<string, ConfirmationEntry>

export interface RunOptions {
  revision: number
  hash: string
  /** Required to run write and destructive saved test cases. */
  confirm?: boolean
  /** The token returned by a preview; it must match the current revision, hash and actor. */
  confirmationToken?: string
  actorID?: string
  /** Confirmation storage; defaults to the module-wide store. Pass one per toolbox to isolate tokens. */
  confirmations?: Confirmations
  /** How long a preview token stays valid. Defaults to five minutes. */
  confirmationTtlMs?: number
  now?: () => number
  /** Secret values redacted from requests, outputs, errors and recorded fixtures. */
  knownSecrets?: readonly string[]
  resolveSecret?: (name: string) => string | Promise<string>
  /** Resolves one auth scheme declared by the checked spec to its credential value for the acting user. */
  resolveAuth?: (scheme: Toolbox.AuthScheme) => string | Promise<string>
  /** When set, live calls must target this origin; `null` rejects every live call. Undefined leaves it unchecked. */
  approvedOrigin?: string | null
  approvedInternalHosts?: readonly string[]
  gate?: (url: URL) => void
  /** Use recorded fixtures instead of calling the live API. */
  replay?: boolean
  fixtures?: readonly Fixture[]
  /** Optional JSON Schema per operation, checked by `matchesOutputSchema` assertions. */
  outputSchemas?: Readonly<Record<string, Record<string, unknown>>>
}

const defaultConfirmations: Confirmations = new Map()
const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60_000

/** Runs validation, lint and saved test cases for one version. Returns one check per kind. */
export async function runChecks(spec: Toolbox.Spec, options: RunOptions): Promise<Toolbox.Check[]> {
  const now = options.now ?? Date.now
  const createdAt = new Date(now()).toISOString()
  const validationErrors = validateSpec(spec)
  const validation = check({
    kind: "validation",
    state: validationErrors.length ? "failed" : "passed",
    revision: options.revision,
    hash: options.hash,
    errors: validationErrors,
    createdAt,
  })
  const findings = ToolboxLint.lintSpec(spec)
  const lintErrors = findings
    .filter((finding) => finding.severity === "error")
    .map((finding) => ({ path: finding.path, message: finding.message }))
  const lint = check({
    kind: "lint",
    state: lintErrors.length ? "failed" : "passed",
    revision: options.revision,
    hash: options.hash,
    errors: lintErrors,
    warnings: findings.filter((finding) => finding.severity === "warning"),
    createdAt,
  })
  const test = await runTestCheck(spec, options, now, createdAt)
  return [validation, lint, test]
}

/**
 * Redacts a live response into a replayable fixture with the same rules as test records: every known secret value
 * is scrubbed from arguments, request, response body and recorded metadata.
 */
export function recordFixture(input: FixtureInput, knownSecrets: readonly string[] = []): Fixture {
  const request =
    input.request === undefined ? undefined : (Redact.value(input.request, knownSecrets) as Toolbox.TestRequest)
  return {
    operation: input.operation,
    arguments: redactArguments(input.arguments, knownSecrets),
    status: input.status,
    body: Redact.body(input.body, knownSecrets),
    ...(request === undefined ? {} : { request }),
    recordedAt: input.recordedAt ?? new Date().toISOString(),
  }
}

/** Runs a live operation call and records its redacted response as a fixture. */
export async function recordLive(
  options: HttpOperation.CallOptions,
  argumentsInput: Record<string, unknown>,
  knownSecrets: readonly string[] = [],
  recordedAt?: string,
): Promise<{ result: HttpOperation.CallResult; fixture: Fixture }> {
  const combinedSecrets = [...new Set([...(options.knownSecrets ?? []), ...knownSecrets])]
  const result = await HttpOperation.call({ ...options, knownSecrets: combinedSecrets }, argumentsInput)
  if (result.status === undefined) throw new Error(result.error ?? "Live test did not receive a response to record.")
  const fixture = recordFixture(
    {
      operation: options.operation.name,
      arguments: argumentsInput,
      status: result.status,
      body: result.body,
      request: result.request,
      ...(recordedAt === undefined ? {} : { recordedAt }),
    },
    combinedSecrets,
  )
  return { result, fixture }
}

/** Stable key for matching a saved test case to its recorded fixture. */
export function fixtureKey(
  operation: string,
  argumentsInput: Record<string, unknown>,
  knownSecrets: readonly string[] = [],
) {
  return Hash.sha256({ operation, arguments: redactArguments(argumentsInput, knownSecrets) })
}

/** Evaluates assertions against a response and returns human-readable failures; an empty list means passed. */
export function assertionFailures(
  assertions: readonly Toolbox.Assertion[],
  response: { status?: number; output: string },
  outputSchema?: unknown,
): string[] {
  const failures: string[] = []
  assertions.forEach((assertion, index) => {
    const label = `Assertion ${index + 1}`
    if (assertion.status !== undefined) {
      if (response.status === undefined) failures.push(`${label}: no response status was recorded.`)
      else if (typeof assertion.status === "number") {
        if (response.status !== assertion.status)
          failures.push(`${label}: expected status ${assertion.status}, received ${response.status}.`)
      } else {
        const actual = `${Math.floor(response.status / 100)}xx`
        if (actual !== assertion.status)
          failures.push(`${label}: expected status ${assertion.status}, received ${response.status}.`)
      }
    }
    if (assertion.matchesOutputSchema === true) {
      if (outputSchema === undefined) failures.push(`${label}: the operation has no output schema to match.`)
      else {
        const parsed = parseOutput(response.output)
        if (!parsed.ok) failures.push(`${label}: output was not JSON, so it could not match the output schema.`)
        else {
          const issues = HttpOperation.validateOutput(outputSchema, parsed.value)
          if (issues.length) failures.push(`${label}: output did not match the output schema: ${issues.join("; ")}.`)
        }
      }
    }
    if (assertion.path !== undefined) {
      const tokens = parseJsonPath(assertion.path)
      if (!tokens) {
        failures.push(`${label}: '${assertion.path}' is not a valid JSON path.`)
        return
      }
      const parsed = parseOutput(response.output)
      if (!parsed.ok) {
        failures.push(`${label}: output was not JSON, so path '${assertion.path}' could not be read.`)
        return
      }
      const found = readPath(parsed.value, tokens)
      if (assertion.exists !== undefined && found.found !== assertion.exists)
        failures.push(
          assertion.exists
            ? `${label}: expected path '${assertion.path}' to exist.`
            : `${label}: expected path '${assertion.path}' not to exist.`,
        )
      if (assertion.equals !== undefined) {
        if (!found.found)
          failures.push(
            `${label}: expected path '${assertion.path}' to equal ${JSON.stringify(assertion.equals)}, but it does not exist.`,
          )
        else if (Hash.canonical(found.value) !== Hash.canonical(assertion.equals))
          failures.push(
            `${label}: expected path '${assertion.path}' to equal ${JSON.stringify(assertion.equals)}, received ${JSON.stringify(found.value)}.`,
          )
      }
    }
  })
  return failures
}

function check(input: {
  kind: Toolbox.CheckKind
  state: Toolbox.CheckState
  revision: number
  hash: string
  errors?: Toolbox.FieldError[]
  warnings?: Toolbox.LintFinding[]
  tests?: Toolbox.TestCaseResult[]
  createdAt: string
}): Toolbox.Check {
  return {
    kind: input.kind,
    state: input.state,
    revision: input.revision,
    hash: input.hash,
    errors: input.errors ?? [],
    warnings: input.warnings ?? [],
    tests: input.tests ?? [],
    createdAt: input.createdAt,
  }
}

function validateSpec(spec: Toolbox.Spec): Toolbox.FieldError[] {
  const source = spec.sources[0]
  const errors = source?.type === "native" ? Native.validateSpec(spec) : HttpOperation.validateSpec(spec)
  if (errors.length) return errors
  return Composite.validate(spec, checkBases(spec), {
    requireSchemas: source?.type === "api" || source?.type === "openapi",
  })
}

function checkBases(spec: Toolbox.Spec): Composite.Base[] {
  const source = spec.sources[0]
  if (!source) return []
  if (source.type === "api" || source.type === "openapi")
    return source.operations.map((operation) => ({
      localName: operation.name,
      http: true,
      tool: HttpOperation.create({
        prefix: spec.prefix,
        source: source.type === "openapi" ? { ...source, type: "api" } : source,
        operation,
        resolveSecret: () => {
          throw new Error("secret")
        },
      }),
    }))
  if (source.type === "native")
    return source.tools.map((name) => ({
      localName: name,
      http: false,
      tool: stubTool(name, name),
    }))
  const names = source.tools ?? []
  return names.map((name) => ({ localName: name, http: false, tool: stubTool(`${spec.prefix}_${name}`, name) }))
}

function stubTool(name: string, description: string): Tool.Info {
  return Tool.define({
    name,
    description,
    input: z.unknown(),
    parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
    strict: false,
    execute: async () => "",
    effect: "read",
    trust: "trusted",
  })
}

async function runTestCheck(
  spec: Toolbox.Spec,
  options: RunOptions,
  now: () => number,
  createdAt: string,
): Promise<Toolbox.Check> {
  const tests = spec.tests ?? []
  const source = spec.sources.find((candidate) => candidate.type === "api")
  if (!tests.length)
    return check({
      kind: "test",
      state: "passed",
      revision: options.revision,
      hash: options.hash,
      createdAt,
    })
  if (!source)
    return check({
      kind: "test",
      state: "failed",
      revision: options.revision,
      hash: options.hash,
      tests: tests.map((entry, index) => ({
        index,
        operation: entry.operation,
        passed: false,
        confirmationRequired: false,
        error: "Saved test cases need an API source.",
      })),
      createdAt,
    })
  const operations = new Map(source.operations.map((entry) => [entry.name, entry]))
  const hasWrite = tests.some((entry) => {
    const operation = operations.get(entry.operation)
    return operation !== undefined && operation.risk !== "read"
  })
  const confirmations = options.confirmations ?? defaultConfirmations
  const ttl = options.confirmationTtlMs ?? DEFAULT_CONFIRMATION_TTL_MS
  const binding = Hash.sha256({
    revision: options.revision,
    hash: options.hash,
    actorID: options.actorID ?? null,
  })
  const tokenErrors = (token: string | undefined) => verifyConfirmation(confirmations, token, binding, now)

  let results: Toolbox.TestCaseResult[]
  if (hasWrite && !options.confirm) {
    pruneConfirmations(confirmations, now)
    const token = crypto.randomUUID()
    confirmations.set(token, { binding, expiresAt: now() + ttl })
    results = []
    for (const [index, entry] of tests.entries()) {
      const operation = operations.get(entry.operation)
      if (!operation) {
        results.push(unknownOperation(index, entry.operation))
        continue
      }
      results.push(
        operation.risk === "read"
          ? await runCase(index, entry, spec, source, operation, options)
          : previewCase(index, entry, spec, source, operation, options, token),
      )
    }
  } else {
    const errors = hasWrite || options.confirmationToken !== undefined ? tokenErrors(options.confirmationToken) : []
    if (errors.length)
      return check({
        kind: "test",
        state: "failed",
        revision: options.revision,
        hash: options.hash,
        errors,
        createdAt,
      })
    if (options.confirmationToken !== undefined) confirmations.delete(options.confirmationToken)
    results = []
    for (const [index, entry] of tests.entries()) {
      const operation = operations.get(entry.operation)
      results.push(
        operation
          ? await runCase(index, entry, spec, source, operation, options)
          : unknownOperation(index, entry.operation),
      )
    }
  }
  return check({
    kind: "test",
    state: results.some((entry) => !entry.passed) ? "failed" : "passed",
    revision: options.revision,
    hash: options.hash,
    tests: results,
    createdAt,
  })
}

function verifyConfirmation(
  confirmations: Confirmations,
  token: string | undefined,
  binding: string,
  now: () => number,
): Toolbox.FieldError[] {
  if (!token)
    return [{ path: ["confirmationToken"], message: "Preview the checks first; confirmationToken is required." }]
  const entry = confirmations.get(token)
  if (!entry) return [{ path: ["confirmationToken"], message: "Unknown confirmation token; preview the checks again." }]
  if (entry.expiresAt <= now()) {
    confirmations.delete(token)
    return [{ path: ["confirmationToken"], message: "Confirmation expired; preview the checks again." }]
  }
  if (entry.binding !== binding)
    return [
      {
        path: ["confirmationToken"],
        message: "The tests changed since the preview; preview the checks again.",
      },
    ]
  return []
}

function pruneConfirmations(confirmations: Confirmations, now: () => number) {
  const time = now()
  for (const [token, entry] of confirmations) if (entry.expiresAt <= time) confirmations.delete(token)
}

function unknownOperation(index: number, operation: string): Toolbox.TestCaseResult {
  return {
    index,
    operation,
    passed: false,
    confirmationRequired: false,
    error: `Unknown operation '${operation}'`,
  }
}

function urlOrigin(value: string): string | null {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function baseRequest(source: Toolbox.ApiSource, operation: Toolbox.HttpOperation, secrets: readonly string[]) {
  return {
    method: operation.method,
    url: Redact.text(source.baseUrl, secrets),
    headers: {},
  }
}

function previewCase(
  index: number,
  entry: Toolbox.TestCase,
  spec: Toolbox.Spec,
  source: Toolbox.ApiSource,
  operation: Toolbox.HttpOperation,
  options: RunOptions,
  confirmationToken: string,
): Toolbox.TestCaseResult {
  const secrets = options.knownSecrets ?? []
  let request: Toolbox.TestRequest
  try {
    request = HttpOperation.preview(
      {
        prefix: spec.prefix,
        source,
        operation,
        ...(spec.auth?.length ? { auth: spec.auth } : {}),
        knownSecrets: secrets,
      },
      entry.arguments,
    )
  } catch (cause) {
    const error = Redact.text(message(cause), secrets)
    return failedCase(index, entry.operation, baseRequest(source, operation, secrets), error)
  }
  return {
    index,
    operation: entry.operation,
    passed: false,
    confirmationRequired: true,
    result: {
      passed: false,
      confirmationRequired: true,
      confirmationToken,
      operation: entry.operation,
      request,
    },
  }
}

async function runCase(
  index: number,
  entry: Toolbox.TestCase,
  spec: Toolbox.Spec,
  source: Toolbox.ApiSource,
  operation: Toolbox.HttpOperation,
  options: RunOptions,
): Promise<Toolbox.TestCaseResult> {
  const secrets = options.knownSecrets ?? []
  if (
    options.approvedOrigin !== undefined &&
    (options.approvedOrigin === null || urlOrigin(source.baseUrl) !== options.approvedOrigin)
  )
    return failedCase(
      index,
      entry.operation,
      baseRequest(source, operation, secrets),
      "Live checks for a change request can only call the base published version's origin.",
    )
  let request: Toolbox.TestRequest
  try {
    request = HttpOperation.preview(
      {
        prefix: spec.prefix,
        source,
        operation,
        ...(spec.auth?.length ? { auth: spec.auth } : {}),
        knownSecrets: secrets,
      },
      entry.arguments,
    )
  } catch (cause) {
    return failedCase(
      index,
      entry.operation,
      baseRequest(source, operation, secrets),
      Redact.text(message(cause), secrets),
    )
  }
  const callOptions: HttpOperation.CallOptions = {
    prefix: spec.prefix,
    source,
    operation,
    resolveSecret: options.resolveSecret,
    ...(spec.auth?.length
      ? {
          auth: spec.auth,
          ...(options.resolveAuth === undefined ? {} : { resolveAuth: options.resolveAuth }),
        }
      : {}),
    approvedInternalHosts: options.approvedInternalHosts,
    gate: options.gate,
    knownSecrets: secrets,
  }
  let response: HttpOperation.CallResult
  if (options.replay) {
    const fixture = findFixture(options.fixtures ?? [], entry.operation, entry.arguments, secrets)
    if (!fixture) {
      return failedCase(
        index,
        entry.operation,
        request,
        `No recorded fixture for operation '${entry.operation}' with these arguments.`,
      )
    }
    try {
      response = await HttpOperation.call(callOptions, entry.arguments, {
        status: fixture.status,
        body: fixture.body,
      })
    } catch (cause) {
      return failedCase(index, entry.operation, request, Redact.text(message(cause), secrets))
    }
  } else {
    try {
      response = await HttpOperation.call(callOptions, entry.arguments)
    } catch (cause) {
      return failedCase(index, entry.operation, request, Redact.text(message(cause), secrets))
    }
  }
  const failures: string[] = []
  if (response.error !== undefined && response.failureKind !== "http") failures.push(response.error)
  if (
    response.failureKind === "http" &&
    !entry.assertions.some((assertion) => assertion.status !== undefined) &&
    response.error !== undefined
  )
    failures.push(response.error)
  failures.push(...assertionFailures(entry.assertions, response, options.outputSchemas?.[entry.operation]))
  const passed = failures.length === 0
  const error = passed ? undefined : failures.join(" ")
  const includeOutput =
    response.output.length > 0 || (response.status !== undefined && response.status >= 200 && response.status < 300)
  return {
    index,
    operation: entry.operation,
    passed,
    confirmationRequired: false,
    result: {
      passed,
      confirmationRequired: false,
      operation: entry.operation,
      request: spec.auth?.length ? request : (response.request ?? request),
      ...(includeOutput ? { output: response.output } : {}),
      ...(error === undefined ? {} : { error }),
    },
    ...(error === undefined ? {} : { error }),
  }
}

function failedCase(
  index: number,
  operation: string,
  request: Toolbox.TestRequest,
  error: string,
): Toolbox.TestCaseResult {
  return {
    index,
    operation,
    passed: false,
    confirmationRequired: false,
    result: { passed: false, confirmationRequired: false, operation, request, error },
    error,
  }
}

function findFixture(
  fixtures: readonly Fixture[],
  operation: string,
  argumentsInput: Record<string, unknown>,
  knownSecrets: readonly string[],
): Fixture | undefined {
  const key = fixtureKey(operation, argumentsInput, knownSecrets)
  return [...fixtures]
    .reverse()
    .find((fixture) => fixtureKey(fixture.operation, fixture.arguments, knownSecrets) === key)
}

function redactArguments(
  argumentsInput: Record<string, unknown>,
  knownSecrets: readonly string[],
): Record<string, unknown> {
  const redacted = Redact.value(argumentsInput, knownSecrets)
  return redacted && typeof redacted === "object" && !Array.isArray(redacted)
    ? (redacted as Record<string, unknown>)
    : {}
}

type PathToken = string | number

function parseJsonPath(path: string): PathToken[] | undefined {
  if (!path.startsWith("$")) return undefined
  const tokens: PathToken[] = []
  let index = 1
  while (index < path.length) {
    const char = path[index]
    if (char === ".") {
      index++
      const start = index
      while (index < path.length && path[index] !== "." && path[index] !== "[") index++
      if (index === start) return undefined
      tokens.push(path.slice(start, index))
      continue
    }
    if (char === "[") {
      index++
      const quote = path[index]
      if (quote === "'" || quote === '"') {
        index++
        let name = ""
        while (index < path.length && path[index] !== quote) {
          if (path[index] === "\\" && index + 1 < path.length) index++
          name += path[index]
          index++
        }
        if (path[index] !== quote) return undefined
        index++
        if (path[index] !== "]") return undefined
        index++
        tokens.push(name)
        continue
      }
      const start = index
      while (index < path.length && path[index] !== "]") index++
      const raw = path.slice(start, index)
      if (!/^\d+$/.test(raw)) return undefined
      index++
      tokens.push(Number(raw))
      continue
    }
    return undefined
  }
  return tokens
}

function readPath(value: unknown, tokens: readonly PathToken[]): { found: boolean; value: unknown } {
  let current = value
  for (const token of tokens) {
    if (typeof token === "number") {
      if (!Array.isArray(current) || token >= current.length) return { found: false, value: undefined }
      current = current[token]
      continue
    }
    if (!current || typeof current !== "object" || Array.isArray(current)) return { found: false, value: undefined }
    if (!Object.prototype.hasOwnProperty.call(current, token)) return { found: false, value: undefined }
    current = (current as Record<string, unknown>)[token]
  }
  return { found: true, value: current }
}

function parseOutput(output: string): { ok: true; value: unknown } | { ok: false } {
  if (!output.trim()) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(output) }
  } catch {
    return { ok: false }
  }
}

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
