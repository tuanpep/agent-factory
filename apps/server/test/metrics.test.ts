import { expect, spyOn, test } from "bun:test"

import { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { z } from "zod"

import { Lease } from "../src/lease"
import { Metrics } from "../src/metrics"

interface Point {
  attributes: { key: string; value: { stringValue: string } }[]
  asInt?: string
  count?: string
  sum?: number
  bucketCounts?: string[]
}

interface Payload {
  resourceMetrics: {
    scopeMetrics: {
      metrics: {
        name: string
        sum?: { dataPoints: Point[] }
        gauge?: { dataPoints: Point[] }
        histogram?: { dataPoints: Point[] }
      }[]
    }[]
  }[]
}

function collector() {
  const bodies: string[] = []
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      bodies.push(await request.text())
      return Response.json({})
    },
  })
  const metrics = () => (JSON.parse(bodies.at(-1)!) as Payload).resourceMetrics[0]!.scopeMetrics[0]!.metrics
  const points = (name: string) => {
    const metric = metrics().find((entry) => entry.name === name)
    return (metric?.sum ?? metric?.gauge ?? metric?.histogram)?.dataPoints ?? []
  }
  /** `label value` to count, for the sums and gauges. */
  const values = (name: string) =>
    Object.fromEntries(
      points(name).map((point) => [point.attributes.map((a) => a.value.stringValue).join(), Number(point.asInt)]),
    )
  return { bodies, points, values, endpoint: `${server.url}v1/metrics`, stop: () => server.stop(true) }
}

test("exports run, tool, token and queue metrics with no content or per-run labels", async () => {
  const sink = collector()
  const script = ScriptedModel.create([
    {
      calls: [{ name: "secret_lookup", arguments: { query: "private-argument" } }],
      usage: { input: 10, output: 3, total: 13, cached: 4 },
    },
    { text: "private-answer", usage: { input: 20, output: 5, total: 25 } },
  ])
  const lookup = Tool.define({
    name: "secret_lookup",
    description: "Fails",
    input: z.object({ query: z.string() }),
    readOnly: true,
    execute: async () => {
      throw new Error("private-failure")
    },
  })
  const engine = Engine.create({
    model: script.model,
    agents: Agent.registry([Agent.define({ name: "private-agent", description: "d", prompt: "p", tools: [lookup] })]),
    store: Store.memory(),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
  })
  const metrics = Metrics.start(
    engine,
    { endpoint: sink.endpoint },
    {
      channel_events: async () => 2,
      broken: async () => {
        throw new Error("down")
      },
    },
  )
  const { runID } = await engine.run({ task: "private-task" })
  metrics.recovered({ resumed: ["run_a"], interrupted: ["run_b", "run_c"] })
  await metrics.close()

  expect(sink.values("xone.runs.started")).toEqual({ "": 1 })
  expect(sink.values("xone.runs.finished")).toEqual({ completed: 1 })
  expect(sink.values("xone.tool.calls")).toEqual({ error: 1 })
  expect(sink.values("xone.tokens")).toEqual({ input: 30, output: 8, cached_input: 4 })
  expect(sink.values("xone.lease.recoveries")).toEqual({ resumed: 1, interrupted: 2 })
  expect(sink.values("xone.queue.depth")).toEqual({ channel_events: 2 })
  expect(sink.points("xone.run.duration")[0]!.count).toBe("1")
  expect(sink.bodies.join()).not.toContain("private")
  expect(sink.bodies.join()).not.toContain("secret_lookup")
  expect(sink.bodies.join()).not.toContain(runID)
  await sink.stop()
})

test("times a run that did not start in this process from when it was created", async () => {
  const sink = collector()
  const listeners: Parameters<Metrics.Source["subscribeAll"]>[0][] = []
  const metrics = Metrics.start(
    {
      subscribeAll: (listener) => {
        listeners.push(listener)
        return () => {}
      },
      store: { get: async () => ({ createdAt: "2026-01-01T00:00:00.000Z" }) },
    },
    { endpoint: sink.endpoint },
  )
  listeners[0]!({
    runID: "run_elsewhere",
    seq: 9,
    time: "2026-01-01T00:00:42.000Z",
    type: "run.finished",
    status: "interrupted",
    answer: "",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  })
  await metrics.close()

  expect(sink.points("xone.run.duration")[0]!.sum).toBe(42)
  await sink.stop()
})

test("counts failed lease renewals, and exports on its interval", async () => {
  const sink = collector()
  const metrics = Metrics.start({ subscribeAll: () => () => {} }, { endpoint: sink.endpoint, intervalMs: 20 })
  using log = spyOn(console, "error").mockImplementation(() => {})
  const stop = Lease.keep(
    { heartbeat: () => Promise.reject(new Error("database is down")) },
    60,
    metrics.leaseRenewalFailed,
  )
  await Bun.sleep(100)
  stop()

  expect(sink.values("xone.lease.renewal_failures")[""]).toBeGreaterThan(0)
  expect(log).toHaveBeenCalled()
  await metrics.close()
  await sink.stop()
})

test("reads the OTLP environment and can be turned off", () => {
  expect(Metrics.fromEnv({})).toBeUndefined()
  expect(Metrics.fromEnv({ XONE_OTEL_TRACES_ENDPOINT: "http://c/v1/traces" })).toBeUndefined()
  expect(Metrics.fromEnv({ XONE_OTEL_ENDPOINT: "http://c:4318/" })?.endpoint).toBe("http://c:4318/v1/metrics")
  expect(Metrics.fromEnv({ XONE_OTEL_ENDPOINT: "http://c/v1/traces" })?.endpoint).toBe("http://c/v1/metrics")
  expect(Metrics.fromEnv({ OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://c/custom" })?.endpoint).toBe("http://c/custom")
  expect(Metrics.fromEnv({ XONE_OTEL_ENDPOINT: "http://c", OTEL_METRICS_EXPORTER: "none" })).toBeUndefined()
})
