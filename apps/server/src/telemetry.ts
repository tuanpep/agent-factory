export * as Telemetry from "./telemetry"

import { createHash } from "node:crypto"

import type { Event } from "@xone/contracts/event"
import type { Provider } from "@xone/contracts/provider"
import type { Run } from "@xone/contracts/run"
import type { Score } from "@xone/contracts/score"
import type { Settings } from "@xone/contracts/settings"
import type { TokenUsage } from "@xone/contracts/token-usage"

/**
 * Optional OTLP/HTTP (JSON) exporter for run events. A run is one trace, each model step is a `chat` child span and
 * each tool call is an `execute_tool` child span under an `invoke_agent` run span. Spans carry `gen_ai.*` attributes
 * from the OpenTelemetry GenAI semantic conventions. Events arrive from the engine after the builder has redacted
 * known secrets; `redact` is applied again at this boundary before anything leaves the process. Content (the task,
 * answers, tool arguments and results, status messages, evaluation explanations) leaves only while the platform
 * setting `telemetry.exportContent` is on.
 */

export interface Source {
  subscribeAll(listener: (event: Event.Streamed) => void): () => void
  /**
   * Optional run lookup so a run resumed without `run.started` can still name its agent and model and link the
   * caller's span.
   */
  store?: {
    get(runID: string): Promise<{ agent: string; model: string } | undefined>
    events(runID: string): Promise<Event.Info[]>
  }
}

/** Where new scores arrive, so each one is exported onto the run's trace as an evaluation result. */
export interface ScoreSource {
  subscribe(listener: (score: Score.Info) => void): () => void
}

/** Looks up the Studio provider an event names by ID, to report which vendor answered. */
export interface ProviderSource {
  get(id: string): Pick<Provider.Info, "kind" | "baseUrl"> | undefined
}

/** The live platform settings, read at each export so a change applies without a restart. */
export interface SettingsSource {
  current(): Pick<Settings.Info, "telemetry">
}

export interface Options {
  /** Full OTLP/HTTP traces URL, for example `http://collector:4318/v1/traces`. */
  endpoint: string
  /** Extra request headers, for example an `Authorization` header. */
  headers?: Record<string, string>
  /** OTel resource `service.name`. Defaults to `xone-server`. */
  serviceName?: string
  /** Applied to every exported attribute, span name and status message. */
  redact?: (text: string) => string
  /** In place of global fetch, for tests. */
  fetch?: typeof fetch
  /** Export request timeout in milliseconds. Defaults to 5000. */
  timeoutMs?: number
}

export interface Control {
  /** False when no endpoint was configured, so nothing is subscribed or exported. */
  readonly enabled: boolean
  /** Waits for every scheduled export to settle. Never rejects. */
  flush(): Promise<void>
  /** Unsubscribes and waits for in-flight exports. Never rejects. */
  close(): Promise<void>
}

/**
 * Reads the bootstrap environment. `XONE_OTEL_ENDPOINT` (or the standard `OTEL_EXPORTER_OTLP_ENDPOINT`) is the base
 * URL and `/v1/traces` is appended; `*_TRACES_ENDPOINT` is used as the full URL. Returns undefined when no endpoint
 * is set, making the exporter optional.
 */
export function fromEnv(env: Record<string, string | undefined>): Options | undefined {
  const traces = first(env.XONE_OTEL_TRACES_ENDPOINT, env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT)
  const base = first(env.XONE_OTEL_ENDPOINT, env.OTEL_EXPORTER_OTLP_ENDPOINT)
  const endpoint = traces ?? (base ? tracesEndpoint(base) : undefined)
  if (!endpoint) return undefined
  const headers = parseHeaders(first(env.XONE_OTEL_HEADERS, env.OTEL_EXPORTER_OTLP_HEADERS))
  const serviceName = first(env.XONE_OTEL_SERVICE_NAME, env.OTEL_SERVICE_NAME) ?? "xone-server"
  return {
    endpoint,
    ...(Object.keys(headers).length ? { headers } : {}),
    serviceName,
    redact: createRedactor(env),
  }
}

export function start(
  source: Source,
  options?: Options,
  sources: {
    scores?: ScoreSource
    providers?: ProviderSource
    settings?: SettingsSource
    content?: (endpoint: string) => boolean
  } = {},
): Control {
  const endpoint = options?.endpoint.trim()
  if (!options || !endpoint) return disabled()

  const headers = options.headers ?? {}
  const serviceName = options.serviceName?.trim() || "xone-server"
  const redact = options.redact ?? ((text: string) => text)
  const fetcher = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 5_000
  const runs = new Map<string, RunState>()
  /** Root span IDs of recently finished runs, so late scores can parent under the run's span. */
  const finishedRoots = new Map<string, string>()
  const MAX_FINISHED_ROOTS = 1000
  const inFlight = new Set<Promise<void>>()

  const deliver = async (payload: OtlpPayload) => {
    const response = await fetcher(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(payload),
      ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    }).catch((cause: unknown) => {
      console.error("Telemetry export failed:", messageOf(cause))
      return undefined
    })
    if (!response) return
    if (!response.ok) {
      const detail = await response.text().catch(() => "")
      console.error(`Telemetry export failed: ${response.status}${detail ? ` ${detail.slice(0, 200)}` : ""}`)
      return
    }
    await response.text().catch(() => "")
  }

  /** No settings source means no content: the default has to be the private one. */
  const payloadOf = (spans: readonly Span[]) =>
    buildPayload(
      spans,
      serviceName,
      redact,
      // Content leaves only for an approved location; run metadata is always sent.
      (sources.settings?.current().telemetry.exportContent ?? false) && (sources.content?.(endpoint) ?? true),
    )

  const track = (task: Promise<void>) => {
    const tracked = task.catch((cause: unknown) => console.error("Telemetry export failed:", messageOf(cause)))
    inFlight.add(tracked)
    void tracked.finally(() => void inFlight.delete(tracked))
  }

  const listener = (event: Event.Streamed) => {
    if (!("seq" in event)) return
    switch (event.type) {
      case "run.started":
        return startRun(event)
      case "run.resumed":
        return resumeRun(event)
      case "step.finished":
        return stepFinished(event)
      case "model.switched":
        return modelSwitched(event)
      case "tool.called":
        return toolCalled(event)
      case "tool.finished":
        return toolFinished(event)
      case "run.failed":
        return runFailed(event)
      case "run.finished":
        return runFinished(event)
      default:
        return
    }
  }

  const ensureState = (event: Event.Info) => {
    const existing = runs.get(event.runID)
    if (existing) return existing
    const at = eventTime(event)
    const traceId = traceIdFor(event.runID)
    const root: Span = {
      traceId,
      spanId: newSpanId(),
      name: "invoke_agent",
      kind: KIND_INTERNAL,
      start: at,
      attributes: new Map<string, AttributeValue>([["gen_ai.operation.name", "invoke_agent"]]),
      status: { code: STATUS_UNSET },
    }
    const state: RunState = {
      runID: event.runID,
      traceId,
      root,
      spans: [root],
      tools: new Map(),
      stepStart: at,
      info: undefined,
    }
    runs.set(event.runID, state)
    // A resumed or recovered run may not have a run.started event in this process.
    if (event.type !== "run.started") rememberRunInfo(state)
    return state
  }

  const rememberRunInfo = (state: RunState) => {
    if (state.info || (state.agent !== undefined && state.model !== undefined)) return
    const store = source.store
    if (!store) return
    const link = store
      .events(state.runID)
      .then((events) => {
        const started = events.find((event) => event.type === "run.started")
        if (started?.traceLink) state.root.links = [started.traceLink]
      })
      .catch(() => undefined)
    const lookup = store
      .get(state.runID)
      .then((info) => {
        if (!info) return
        state.agent = info.agent
        state.model = info.model
        setAttribute(state.root, "gen_ai.agent.name", info.agent)
        setAttribute(state.root, "gen_ai.request.model", info.model)
        for (const span of state.spans) {
          if (span.name === "chat") setAttribute(span, "gen_ai.request.model", info.model)
        }
      })
      .catch(() => undefined)
    state.info = Promise.all([link, lookup]).then(() => undefined)
  }

  const startRun = (event: Event.Of<"run.started">) => {
    const state = ensureState(event)
    const at = eventTime(event)
    state.agent = event.agent
    state.model = event.model
    state.stepStart = at
    setAttribute(state.root, "gen_ai.agent.name", event.agent)
    setAttribute(state.root, "gen_ai.request.model", event.model)
    setAttribute(state.root, "gen_ai.input.messages", messages("user", event.task))
    // A link, never a parent: the trace ID stays the one derived from the run ID.
    if (event.traceLink) state.root.links = [event.traceLink]
  }

  const resumeRun = (event: Event.Of<"run.resumed">) => {
    const state = ensureState(event)
    state.stepStart = eventTime(event)
    rememberRunInfo(state)
  }

  const modelSwitched = (event: Event.Of<"model.switched">) => {
    const state = ensureState(event)
    state.model = event.to
    setAttribute(state.root, "gen_ai.request.model", event.to)
  }

  const stepFinished = (event: Event.Of<"step.finished">) => {
    const state = ensureState(event)
    const end = eventTime(event)
    const start = Math.min(state.stepStart, end)
    const answered = event.model ?? state.model
    const span: Span = {
      traceId: state.traceId,
      spanId: newSpanId(),
      parentSpanId: state.root.spanId,
      name: "chat",
      kind: KIND_CLIENT,
      start,
      end,
      attributes: new Map<string, AttributeValue>([["gen_ai.operation.name", "chat"]]),
      status: { code: STATUS_OK },
    }
    const provider = event.provider === undefined ? undefined : sources.providers?.get(event.provider)
    if (provider) setAttribute(span, "gen_ai.provider.name", providerName(provider))
    if (answered !== undefined) {
      state.model = answered
      setAttribute(state.root, "gen_ai.request.model", answered)
      setAttribute(span, "gen_ai.request.model", answered)
    }
    if (event.finishReason !== null) setAttribute(span, "gen_ai.response.finish_reasons", [event.finishReason])
    if (event.usage) setUsage(span, event.usage)
    if (event.text !== null) {
      setAttribute(span, "gen_ai.output.messages", messages("assistant", event.text, event.finishReason))
    }
    state.spans.push(span)
    state.stepStart = end
  }

  const toolCalled = (event: Event.Of<"tool.called">) => {
    const state = ensureState(event)
    const key = toolKey(event)
    if (state.tools.has(key)) return
    const span: Span = {
      traceId: state.traceId,
      spanId: newSpanId(),
      parentSpanId: state.root.spanId,
      name: "execute_tool",
      kind: KIND_INTERNAL,
      start: eventTime(event),
      attributes: new Map<string, AttributeValue>([
        ["gen_ai.operation.name", "execute_tool"],
        ["gen_ai.tool.name", event.tool],
        ["gen_ai.tool.call.id", event.callID],
        ["gen_ai.tool.call.arguments", event.arguments],
      ]),
      status: { code: STATUS_UNSET },
    }
    state.tools.set(key, span)
    state.spans.push(span)
  }

  const toolFinished = (event: Event.Of<"tool.finished">) => {
    const state = ensureState(event)
    const key = toolKey(event)
    const end = eventTime(event)
    const found = state.tools.get(key)
    const span: Span =
      found ??
      (() => {
        const duration = Number.isFinite(event.durationMs) && event.durationMs > 0 ? event.durationMs : 0
        const created: Span = {
          traceId: state.traceId,
          spanId: newSpanId(),
          parentSpanId: state.root.spanId,
          name: "execute_tool",
          kind: KIND_INTERNAL,
          start: Math.max(0, end - duration),
          attributes: new Map<string, AttributeValue>(),
          status: { code: STATUS_UNSET },
        }
        state.tools.set(key, created)
        state.spans.push(created)
        return created
      })()
    span.end = end
    setAttribute(span, "gen_ai.operation.name", "execute_tool")
    setAttribute(span, "gen_ai.tool.name", event.tool)
    setAttribute(span, "gen_ai.tool.call.id", event.callID)
    setAttribute(span, "gen_ai.tool.call.result", event.output)
    span.status = event.isError ? { code: STATUS_ERROR, message: event.output } : { code: STATUS_OK }
    state.stepStart = end
  }

  const runFailed = (event: Event.Of<"run.failed">) => {
    const state = ensureState(event)
    state.failed = event.message
  }

  const runFinished = (event: Event.Of<"run.finished">) => {
    const state = ensureState(event)
    const end = eventTime(event)
    const root = state.root
    root.end = end
    if (root.start > end) root.start = end
    setAttribute(root, "xone.run.status", event.status)
    setUsage(root, event.usage)
    setAttribute(root, "gen_ai.output.messages", messages("assistant", event.answer))
    root.status = runStatus(event.status, state.failed ?? event.answer)
    for (const span of state.spans) if (span.end === undefined) span.end = end
    rememberRoot(event.runID, root.spanId)
    runs.delete(event.runID)
    const ready = state.info ?? Promise.resolve()
    track(
      ready
        .then(() => deliver(payloadOf(state.spans)))
        .catch((cause: unknown) => console.error("Telemetry export failed:", messageOf(cause))),
    )
  }

  const rememberRoot = (runID: string, spanID: string) => {
    finishedRoots.set(runID, spanID)
    if (finishedRoots.size > MAX_FINISHED_ROOTS) {
      const oldest = finishedRoots.keys().next().value
      if (oldest !== undefined) finishedRoots.delete(oldest)
    }
  }

  const evaluationLabel = (score: Score.Info) =>
    score.source === "user" ? (score.value >= 0.5 ? "thumbs_up" : "thumbs_down") : score.value >= 0.5 ? "pass" : "fail"

  const scoreAttributes = (score: Score.Info): Map<string, AttributeValue> =>
    new Map<string, AttributeValue>([
      ["gen_ai.evaluation.name", score.scorerID],
      ["gen_ai.evaluation.score.value", score.value],
      ["gen_ai.evaluation.score.label", evaluationLabel(score)],
      ["gen_ai.evaluation.explanation", score.reason],
      ["xone.score.id", score.id],
      ["xone.score.source", score.source],
      ["xone.score.agent.version", score.agentVersion],
    ])

  const scoreListener = (score: Score.Info) => {
    const traceId = traceIdFor(score.runID)
    const parentSpanId = finishedRoots.get(score.runID) ?? runs.get(score.runID)?.root.spanId
    const parsed = Date.parse(score.createdAt)
    const at = Number.isFinite(parsed) ? parsed : Date.now()
    const attributes = scoreAttributes(score)
    const span: Span = {
      traceId,
      spanId: newSpanId(),
      ...(parentSpanId ? { parentSpanId } : {}),
      name: "gen_ai.evaluation.result",
      kind: KIND_INTERNAL,
      start: at,
      end: at,
      attributes,
      events: [{ at, name: "gen_ai.evaluation.result", attributes }],
      status: { code: STATUS_OK },
    }
    track(deliver(payloadOf([span])))
  }

  const unsubscribe = source.subscribeAll(listener)
  const unsubscribeScores = sources.scores?.subscribe(scoreListener)

  const flush = async () => {
    while (inFlight.size) await Promise.all([...inFlight])
  }

  return {
    enabled: true,
    flush,
    async close() {
      unsubscribe()
      unsubscribeScores?.()
      runs.clear()
      finishedRoots.clear()
      await flush()
    },
  }
}

type Redactor = (text: string) => string
type AttributeValue = string | number | boolean | readonly AttributeValue[]
type Status = { code: typeof STATUS_UNSET | typeof STATUS_OK | typeof STATUS_ERROR; message?: string }

interface SpanEvent {
  at: number
  name: string
  attributes: Map<string, AttributeValue>
}

interface Span {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: typeof KIND_INTERNAL | typeof KIND_CLIENT
  start: number
  end?: number
  attributes: Map<string, AttributeValue>
  events?: SpanEvent[]
  links?: Run.TraceLink[]
  status: Status
}

interface RunState {
  runID: string
  traceId: string
  root: Span
  spans: Span[]
  tools: Map<string, Span>
  stepStart: number
  agent?: string
  model?: string
  failed?: string
  info: Promise<void> | undefined
}

interface OtlpValue {
  stringValue?: string
  boolValue?: boolean
  intValue?: string
  doubleValue?: number
  arrayValue?: { values: OtlpValue[] }
}

interface OtlpAttribute {
  key: string
  value: OtlpValue
}

interface OtlpEvent {
  timeUnixNano: string
  name: string
  attributes: OtlpAttribute[]
}

interface OtlpSpan {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  startTimeUnixNano: string
  endTimeUnixNano: string
  attributes: OtlpAttribute[]
  events?: OtlpEvent[]
  links?: Run.TraceLink[]
  status?: { code: number; message?: string }
}

interface OtlpPayload {
  resourceSpans: {
    resource: { attributes: OtlpAttribute[] }
    scopeSpans: {
      scope: { name: string; version: string }
      spans: OtlpSpan[]
    }[]
  }[]
}

/** Well-known `gen_ai.provider.name` values of vendors reached through the OpenAI-compatible protocol. */
const PROVIDER_HOSTS = new Map([
  ["api.deepseek.com", "deepseek"],
  ["api.groq.com", "groq"],
  ["api.mistral.ai", "mistral"],
  ["api.moonshot.ai", "moonshot_ai"],
  ["api.perplexity.ai", "perplexity"],
  ["api.x.ai", "x_ai"],
  ["generativelanguage.googleapis.com", "gcp.gemini"],
])

/** Attributes that carry what people, models and tools said. A new one of this sort belongs here. */
const CONTENT_ATTRIBUTES = new Set([
  "gen_ai.input.messages",
  "gen_ai.output.messages",
  "gen_ai.tool.call.arguments",
  "gen_ai.tool.call.result",
  "gen_ai.evaluation.explanation",
])

const KIND_INTERNAL = 1
const KIND_CLIENT = 3
const STATUS_UNSET = 0
const STATUS_OK = 1
const STATUS_ERROR = 2

function disabled(): Control {
  return {
    enabled: false,
    flush: async () => undefined,
    close: async () => undefined,
  }
}

function buildPayload(spans: readonly Span[], serviceName: string, redact: Redactor, content: boolean): OtlpPayload {
  return {
    resourceSpans: [
      {
        resource: { attributes: [otlpAttribute("service.name", serviceName, redact)] },
        scopeSpans: [
          {
            scope: { name: "@xone/server", version: "0.1.0" },
            spans: spans.map((span) => otlpSpan(span, redact, content)),
          },
        ],
      },
    ],
  }
}

function otlpSpan(span: Span, redact: Redactor, content: boolean): OtlpSpan {
  const attributes = (values: Map<string, AttributeValue>) =>
    [...values]
      .filter(([key]) => content || !CONTENT_ATTRIBUTES.has(key))
      .map(([key, value]) => otlpAttribute(key, value, redact))
  return {
    traceId: span.traceId,
    spanId: span.spanId,
    ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
    name: redact(span.name),
    kind: span.kind,
    startTimeUnixNano: nano(span.start),
    endTimeUnixNano: nano(span.end ?? span.start),
    attributes: attributes(span.attributes),
    ...(span.links ? { links: span.links } : {}),
    ...(span.events?.length
      ? {
          events: span.events.map((event) => ({
            timeUnixNano: nano(event.at),
            name: redact(event.name),
            attributes: attributes(event.attributes),
          })),
        }
      : {}),
    status: {
      code: span.status.code,
      ...(content && span.status.message ? { message: truncate(redact(span.status.message), 1024) } : {}),
    },
  }
}

function otlpAttribute(key: string, value: AttributeValue, redact: Redactor): OtlpAttribute {
  if (key === "gen_ai.evaluation.score.value" && typeof value === "number") {
    return { key, value: { doubleValue: value } }
  }
  return { key, value: otlpValue(value, redact) }
}

function otlpValue(value: AttributeValue, redact: Redactor): OtlpValue {
  if (typeof value === "string") return { stringValue: redact(value) }
  if (typeof value === "boolean") return { boolValue: value }
  if (typeof value === "number") {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value }
  }
  return { arrayValue: { values: value.map((item) => otlpValue(item, redact)) } }
}

function runStatus(status: Event.Of<"run.finished">["status"], message: string): Status {
  if (status === "completed") return { code: STATUS_OK }
  if (status === "failed" || status === "aborted" || status === "interrupted") return { code: STATUS_ERROR, message }
  return { code: STATUS_UNSET }
}

function setAttribute(span: Span, key: string, value: AttributeValue | undefined) {
  if (value === undefined) return
  span.attributes.set(key, value)
}

/** `input_tokens` includes the cached ones, which the convention also wants on their own when there are any. */
function setUsage(span: Span, usage: TokenUsage.Info) {
  setAttribute(span, "gen_ai.usage.input_tokens", usage.input)
  setAttribute(span, "gen_ai.usage.output_tokens", usage.output)
  if (usage.cached > 0) setAttribute(span, "gen_ai.usage.cache_read.input_tokens", usage.cached)
}

/** One text message as the JSON string form of `gen_ai.input.messages` and `gen_ai.output.messages`. */
function messages(role: "user" | "assistant", content: string, finishReason?: string | null) {
  const reason = finishReason === "tool_calls" ? "tool_call" : finishReason
  return JSON.stringify([{ role, parts: [{ type: "text", content }], ...(reason ? { finish_reason: reason } : {}) }])
}

/**
 * The `gen_ai.provider.name` of a Studio provider. An OpenAI-compatible endpoint on a host we do not know is reported
 * as `openai`: the convention lets the name follow the API flavor the instrumentation speaks.
 */
function providerName(provider: Pick<Provider.Info, "kind" | "baseUrl">) {
  if (provider.kind === "anthropic") return "anthropic"
  const host = provider.baseUrl ? new URL(provider.baseUrl).hostname : "api.openai.com"
  if (host.endsWith(".openai.azure.com")) return "azure.ai.openai"
  return PROVIDER_HOSTS.get(host) ?? "openai"
}

function toolKey(event: { step: number; callID: string }) {
  return `${event.step}:${event.callID}`
}

function eventTime(event: Event.Info) {
  const parsed = Date.parse(event.time)
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function nano(ms: number) {
  return String(BigInt(Math.max(0, Math.trunc(ms))) * 1_000_000n)
}

function newSpanId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function traceIdFor(runID: string) {
  const match = /^run_([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/.exec(runID)
  if (match) return `${match[1]}${match[2]}${match[3]}${match[4]}${match[5]}`
  return createHash("sha256").update(runID).digest("hex").slice(0, 32)
}

function first(...values: (string | undefined)[]) {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed) return trimmed
  }
  return undefined
}

function tracesEndpoint(base: string) {
  const trimmed = base.replace(/\/+$/, "")
  return /\/v1\/traces$/.test(trimmed) ? trimmed : `${trimmed}/v1/traces`
}

/** The `key=value,key=value` form of the OTLP headers variables. */
export function parseHeaders(raw: string | undefined) {
  const headers: Record<string, string> = {}
  for (const pair of raw?.split(",") ?? []) {
    const entry = pair.trim()
    if (!entry) continue
    const index = entry.indexOf("=")
    if (index <= 0) continue
    const key = entry.slice(0, index).trim()
    if (!key) continue
    const encoded = entry.slice(index + 1).trim()
    try {
      headers[key] = decodeURIComponent(encoded)
    } catch {
      headers[key] = encoded
    }
  }
  return headers
}

/** Bootstrap values that hold secrets, so they are scrubbed even if an event carried one. */
function createRedactor(env: Record<string, string | undefined>): Redactor {
  const secrets = new Set<string>()
  for (const [key, value] of Object.entries(env)) {
    if (!value || !value.trim()) continue
    if (key === "XONE_SECRET_KEY_ACTIVE") continue
    if (key === "XONE_SECRET_KEYS") {
      for (const entry of value.split(",")) {
        const trimmed = entry.trim()
        const index = trimmed.indexOf(":")
        const material = (index >= 0 ? trimmed.slice(index + 1) : trimmed).trim()
        if (material.length >= 4) secrets.add(material)
      }
      continue
    }
    if (
      value.length >= 4 &&
      /(^|_)(SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|APIKEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL)(_|$)/i.test(key)
    ) {
      secrets.add(value)
    }
  }
  const database = env.XONE_DATABASE_URL?.trim()
  if (database) {
    try {
      const password = new URL(database).password
      if (password.length >= 4) secrets.add(decodeURIComponent(password))
    } catch {
      // A URL without a parseable password has nothing extra to redact.
    }
  }
  const ordered = [...secrets].toSorted((left, right) => right.length - left.length)
  if (!ordered.length) return (text: string) => text
  return (text: string) => ordered.reduce((result, secret) => result.replaceAll(secret, "***"), text)
}

function truncate(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function messageOf(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
