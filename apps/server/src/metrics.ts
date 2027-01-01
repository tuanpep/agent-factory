export * as Metrics from "./metrics"

import type { Event } from "@xone/contracts/event"

import { Telemetry } from "./telemetry"

/**
 * Optional OTLP/HTTP (JSON) metrics exporter: run counts and durations, queue depth, tool calls and errors, token use
 * and lease recoveries. Values are cumulative since the process started. Every label comes from a fixed set in the
 * code, never from a run, user, agent, model or tool, so no content leaves and the number of series stays small.
 */

export interface Source {
  subscribeAll(listener: (event: Event.Streamed) => void): () => void
  /** Finds when a run was created, for one that ends here without having started in this process. */
  store?: { get(runID: string): Promise<{ createdAt: string } | undefined> }
}

/** The work waiting in each named queue, read at every export. The names become the `queue` label. */
export type Queues = Record<string, () => Promise<number>>

export interface Options {
  /** Full OTLP/HTTP metrics URL, for example `http://collector:4318/v1/metrics`. */
  endpoint: string
  headers?: Record<string, string>
  /** OTel resource `service.name`. Defaults to `xone-server`. */
  serviceName?: string
  /** Time between exports in milliseconds. Defaults to 60000. */
  intervalMs?: number
  /** Export request timeout in milliseconds. Defaults to 5000. */
  timeoutMs?: number
}

export interface Recovery {
  resumed: readonly string[]
  interrupted: readonly string[]
}

export interface Control {
  /** False when no endpoint was configured, so nothing is subscribed or exported. */
  readonly enabled: boolean
  /** Counts the runs a recovery sweep took over from a process whose lease lapsed. */
  recovered(recovery: Recovery): void
  /** Counts a lease renewal that failed. */
  leaseRenewalFailed(): void
  /** Exports the current values now. Never rejects. */
  flush(): Promise<void>
  /** Unsubscribes and exports one last time. Never rejects. */
  close(): Promise<void>
}

/**
 * Reads the same bootstrap environment as `Telemetry.fromEnv`: `XONE_OTEL_ENDPOINT` (or
 * `OTEL_EXPORTER_OTLP_ENDPOINT`) is the base URL and `/v1/metrics` is appended; `*_METRICS_ENDPOINT` is used as the
 * full URL. Returns undefined when neither is set or `OTEL_METRICS_EXPORTER` is `none`.
 */
export function fromEnv(env: Record<string, string | undefined>): Options | undefined {
  if (env.OTEL_METRICS_EXPORTER?.trim().toLowerCase() === "none") return undefined
  const full = env.XONE_OTEL_METRICS_ENDPOINT?.trim() || env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT?.trim()
  const base = env.XONE_OTEL_ENDPOINT?.trim() || env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
  const endpoint = full || (base ? `${base.replace(/\/+$/, "").replace(/\/v1\/traces$/, "")}/v1/metrics` : undefined)
  if (!endpoint) return undefined
  const headers = Telemetry.parseHeaders(
    env.XONE_OTEL_HEADERS?.trim() ||
      env.OTEL_EXPORTER_OTLP_METRICS_HEADERS?.trim() ||
      env.OTEL_EXPORTER_OTLP_HEADERS?.trim(),
  )
  const interval = Number(env.OTEL_METRIC_EXPORT_INTERVAL?.trim())
  return {
    endpoint,
    headers,
    serviceName: env.XONE_OTEL_SERVICE_NAME?.trim() || env.OTEL_SERVICE_NAME?.trim() || "xone-server",
    ...(interval > 0 ? { intervalMs: interval } : {}),
  }
}

/** Upper bounds of the run duration buckets, in seconds. */
const DURATION_BOUNDS = [0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800, 3600]
const CUMULATIVE = 2

type Labels = Record<string, string>
type Histogram = { labels: Labels; count: number; sum: number; buckets: number[] }

export function start(source: Source, options?: Options, queues: Queues = {}): Control {
  const endpoint = options?.endpoint.trim()
  if (!options || !endpoint) return disabled()

  const startedAt = Date.now()
  const timeoutMs = options.timeoutMs ?? 5_000
  const resource = [
    attribute("service.name", options.serviceName?.trim() || "xone-server"),
    // Replicas each count from their own start, so a collector must not merge their series.
    attribute("service.instance.id", crypto.randomUUID()),
  ]
  const counters = new Map<string, Map<string, { labels: Labels; value: number }>>()
  const durations = new Map<string, Histogram>()
  const runStarts = new Map<string, number>()
  const pending = new Set<Promise<void>>()

  const count = (name: string, labels: Labels, by = 1) => {
    const series = counters.get(name) ?? new Map<string, { labels: Labels; value: number }>()
    counters.set(name, series)
    const key = JSON.stringify(labels)
    series.set(key, { labels, value: (series.get(key)?.value ?? 0) + by })
  }
  // Zero from the start, so an alert on an increase sees the first one.
  count("xone.lease.recoveries", { outcome: "resumed" }, 0)
  count("xone.lease.recoveries", { outcome: "interrupted" }, 0)
  count("xone.lease.renewal_failures", {}, 0)

  const observe = (status: string, seconds: number) => {
    const histogram = durations.get(status) ?? {
      labels: { status },
      count: 0,
      sum: 0,
      buckets: new Array<number>(DURATION_BOUNDS.length + 1).fill(0),
    }
    durations.set(status, histogram)
    const found = DURATION_BOUNDS.findIndex((bound) => seconds <= bound)
    histogram.buckets[found < 0 ? DURATION_BOUNDS.length : found]!++
    histogram.count++
    histogram.sum += seconds
  }

  const track = (task: Promise<unknown>) => {
    const tracked: Promise<void> = task
      .then(() => undefined)
      .catch((cause: unknown) => console.error("Metrics export failed:", messageOf(cause)))
      .finally(() => void pending.delete(tracked))
    pending.add(tracked)
  }

  const tokens = (usage: { input: number; output: number; cached: number }) => {
    count("xone.tokens", { type: "input" }, usage.input)
    count("xone.tokens", { type: "output" }, usage.output)
    count("xone.tokens", { type: "cached_input" }, usage.cached)
  }

  const unsubscribe = source.subscribeAll((event) => {
    if (!("seq" in event)) return
    switch (event.type) {
      case "run.started":
        runStarts.set(event.runID, Date.parse(event.time))
        return count("xone.runs.started", {})
      case "step.finished":
        return event.usage ? tokens(event.usage) : undefined
      case "completion.evaluated":
        return event.usage ? tokens(event.usage) : undefined
      case "tool.finished":
        return count("xone.tool.calls", { outcome: event.notRun ?? (event.isError ? "error" : "ok") })
      case "run.finished": {
        count("xone.runs.finished", { status: event.status })
        const end = Date.parse(event.time)
        const known = runStarts.get(event.runID)
        runStarts.delete(event.runID)
        const record = (from: number) => {
          if (Number.isFinite(end - from)) observe(event.status, Math.max(0, end - from) / 1000)
        }
        if (known !== undefined) return record(known)
        const lookup = source.store?.get(event.runID)
        if (lookup) track(lookup.then((run) => (run ? record(Date.parse(run.createdAt)) : undefined)))
        return
      }
      default:
        return
    }
  })

  const depths = () =>
    Promise.all(
      Object.entries(queues).map(async ([queue, depth]) => {
        const value = await depth().catch((cause: unknown) => {
          console.error(`Could not read the depth of queue ${queue}:`, messageOf(cause))
          return undefined
        })
        return value === undefined ? [] : [{ labels: { queue }, value }]
      }),
    ).then((points) => points.flat())

  const payload = async () => {
    const queued = await depths()
    const window = { startTimeUnixNano: nano(startedAt), timeUnixNano: nano(Date.now()) }
    const points = (values: Iterable<{ labels: Labels; value: number }>) =>
      [...values].map(({ labels, value }) => ({ ...window, attributes: attributes(labels), asInt: String(value) }))
    const metrics = [
      ...[...counters].map(([name, series]) => ({
        name,
        sum: { aggregationTemporality: CUMULATIVE, isMonotonic: true, dataPoints: points(series.values()) },
      })),
      ...(durations.size
        ? [
            {
              name: "xone.run.duration",
              unit: "s",
              histogram: {
                aggregationTemporality: CUMULATIVE,
                dataPoints: [...durations.values()].map((histogram) => ({
                  ...window,
                  attributes: attributes(histogram.labels),
                  count: String(histogram.count),
                  sum: histogram.sum,
                  bucketCounts: histogram.buckets.map(String),
                  explicitBounds: DURATION_BOUNDS,
                })),
              },
            },
          ]
        : []),
      ...(queued.length ? [{ name: "xone.queue.depth", gauge: { dataPoints: points(queued) } }] : []),
    ]
    return {
      resourceMetrics: [
        { resource: { attributes: resource }, scopeMetrics: [{ scope: { name: "@xone/server" }, metrics }] },
      ],
    }
  }

  const deliver = async () => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...options.headers },
      body: JSON.stringify(await payload()),
      ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    })
    const detail = await response.text().catch(() => "")
    if (!response.ok) console.error(`Metrics export failed: ${response.status} ${detail.slice(0, 200)}`)
  }

  // One export at a time, so a slow collector never gets an older total after a newer one.
  let last = Promise.resolve()
  const flush = async () => {
    await Promise.all([...pending])
    last = last.then(deliver).catch((cause: unknown) => console.error("Metrics export failed:", messageOf(cause)))
    await last
  }

  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    if (closed) return
    timer = setTimeout(() => void flush().then(schedule), options.intervalMs ?? 60_000)
    timer.unref?.()
  }
  schedule()

  return {
    enabled: true,
    recovered({ resumed, interrupted }) {
      count("xone.lease.recoveries", { outcome: "resumed" }, resumed.length)
      count("xone.lease.recoveries", { outcome: "interrupted" }, interrupted.length)
    },
    leaseRenewalFailed: () => count("xone.lease.renewal_failures", {}),
    flush,
    async close() {
      if (closed) return
      closed = true
      if (timer !== undefined) clearTimeout(timer)
      unsubscribe()
      await flush()
      runStarts.clear()
    },
  }
}

function disabled(): Control {
  return {
    enabled: false,
    recovered: () => undefined,
    leaseRenewalFailed: () => undefined,
    flush: async () => undefined,
    close: async () => undefined,
  }
}

function attribute(key: string, value: string) {
  return { key, value: { stringValue: value } }
}

function attributes(labels: Labels) {
  return Object.entries(labels).map(([key, value]) => attribute(key, value))
}

function nano(ms: number) {
  return String(BigInt(Math.trunc(ms)) * 1_000_000n)
}

function messageOf(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
