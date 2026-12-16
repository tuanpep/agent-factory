import { afterEach, expect, test } from "bun:test"
import { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { Event } from "@xone/contracts/event"
import { Presentation } from "@xone/contracts/presentation"
import { Run } from "@xone/contracts/run"
import { Weather } from "@xone/contracts/weather"

import { WeatherPack } from "../src/weather"

const springfield = {
  name: "Springfield",
  admin1: "Illinois",
  country: "United States",
  country_code: "US",
  latitude: 39.8,
  longitude: -89.65,
}
const other = { ...springfield, admin1: "Massachusetts", latitude: 42.1, longitude: -72.6 }
const forecast = {
  timezone: "America/Chicago",
  current_units: { time: "iso8601", temperature_2m: "°C", apparent_temperature: "°C", wind_speed_10m: "km/h" },
  current: { time: "2026-12-15T09:15", temperature_2m: -3.5, apparent_temperature: null, wind_speed_10m: 0 },
  daily_units: {
    time: "iso8601",
    temperature_2m_max: "°C",
    temperature_2m_min: "°C",
    precipitation_probability_max: "%",
  },
  daily: {
    time: ["2026-12-15", "2026-12-16", "2026-12-17"],
    temperature_2m_max: [0, 2, 7],
    temperature_2m_min: [-5, -1, 1],
    precipitation_probability_max: [null, 0, 30],
  },
}
const expected: Weather.Forecast = {
  location: "Springfield, Illinois, United States",
  timezone: "America/Chicago",
  current: { time: "2026-12-15T09:15", temperature: -3.5, wind: 0 },
  days: [
    { date: "2026-12-15", high: 0, low: -5 },
    { date: "2026-12-16", high: 2, low: -1, probability: 0 },
    { date: "2026-12-17", high: 7, low: 1, probability: 30 },
  ],
}

const servers: ReturnType<typeof Bun.serve>[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true)
})

function provider(response = Response.json(forecast), search?: (url: URL) => Response) {
  const urls: URL[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      urls.push(url)
      if (url.pathname === "/v1/forecast") return response.clone()
      if (url.pathname !== "/v1/search") return new Response("not found", { status: 404 })
      if (search) return search(url)
      const name = url.searchParams.get("name")
      return Response.json(
        name === "Springfield"
          ? { results: [springfield, other] }
          : name === "Springfield, Illinois"
            ? { results: [springfield] }
            : name === "Springfield, Massachusetts"
              ? { results: [other] }
              : { generationtime_ms: 0 },
      )
    },
  })
  servers.push(server)
  const tools = WeatherPack.create({
    geocodingOrigin: `http://localhost:${server.port}`,
    forecastOrigin: `http://127.0.0.1:${server.port}`,
    approvedInternalHosts: () => ["localhost", "127.0.0.1"],
  }).tools({})
  return { urls, tools }
}

function lookup(region: string | null, city = "Springfield") {
  return { name: "weather_forecast", arguments: { city, region, countryCode: "US" } }
}

test("qualified Open-Meteo data reaches the model as text, and run and replay as a presentation", async () => {
  const { urls, tools } = provider()
  const store = Store.memory()
  const scripted = ScriptedModel.create([
    { calls: [lookup("Illinois")] },
    { text: Presentation.USE },
    { text: "Next turn." },
  ])
  const engine = Engine.create({
    store,
    model: scripted.model,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 500,
    agents: Agent.registry([Agent.define({ name: "test", description: "", prompt: "", tools })]),
  })
  const session = await engine.createSession({})
  const live: Event.Streamed[] = []
  engine.subscribeAll((event) => live.push(event))
  const { runID, answer } = await engine.run({ task: "Weather in Springfield, Illinois", sessionID: session.id })
  expect(answer).toContain("Current at 2026-12-15 09:15: -3.5 °C, feels like unavailable, wind 0 km/h.")
  expect(answer).toContain("Source: Open-Meteo.")
  expect(live.some((event) => event.type === "text.delta")).toBe(false)
  expect(JSON.stringify(live)).not.toContain(Presentation.USE)
  expect(urls.map((url) => url.pathname)).toEqual(["/v1/search", "/v1/forecast"])
  expect(urls[0]?.searchParams.get("countryCode")).toBe("US")
  expect(urls[1]?.searchParams.get("latitude")).toBe("39.8")
  expect(urls[1]?.searchParams.get("timezone")).toBe("auto")
  expect(urls[1]?.searchParams.get("forecast_days")).toBe("3")
  const presentation = Weather.presentation(expected)
  expect(Run.Info.parse(await store.get(runID))).toMatchObject({ status: "completed", answer, presentation })
  const replay: Event.Streamed[] = []
  await engine.subscribe(runID, 0, (event) => replay.push(event))
  expect(Event.Info.parse(replay.at(-1))).toMatchObject({ type: "run.finished", answer, presentation })
  expect(scripted.requests[1]?.messages.at(-1)).toMatchObject({
    role: "tool",
    content: expect.stringContaining(JSON.stringify(expected)),
  })
  expect(JSON.stringify(scripted.requests[1]?.messages)).not.toContain("WeatherCard(")
  const next = await engine.run({ task: "Thanks", sessionID: session.id })
  expect((await store.get(next.runID))?.presentation).toBeUndefined()
  expect(scripted.requests[2]?.messages).toContainEqual({ role: "assistant", content: answer })
  expect(JSON.stringify(scripted.requests[2]?.messages)).not.toContain(Presentation.USE)
})

test.each([
  {
    title: "ambiguous place",
    response: Response.json(forecast),
    call: lookup(null),
    text: "Multiple possible locations",
    requests: 1,
  },
  {
    title: "no match",
    response: Response.json(forecast),
    call: lookup(null, "Not found"),
    text: "No exact location",
    requests: 1,
  },
  {
    title: "bad provider status",
    response: new Response("unavailable", { status: 503 }),
    call: lookup("Illinois"),
    text: "unavailable",
    requests: 2,
  },
  {
    title: "uneven arrays",
    response: Response.json({ ...forecast, daily: { ...forecast.daily, temperature_2m_min: [0, 1] } }),
    call: lookup("Illinois"),
    text: "invalid forecast data",
    requests: 2,
  },
  {
    title: "days do not start on the current local date",
    response: Response.json({
      ...forecast,
      daily: { ...forecast.daily, time: ["2026-12-16", "2026-12-17", "2026-12-18"] },
    }),
    call: lookup("Illinois"),
    text: "invalid forecast data",
    requests: 2,
  },
  {
    title: "no measurements",
    response: Response.json({
      ...forecast,
      current: { ...forecast.current, temperature_2m: null, wind_speed_10m: null },
      daily: {
        ...forecast.daily,
        temperature_2m_max: [null, null, null],
        temperature_2m_min: [null, null, null],
        precipitation_probability_max: [null, null, null],
      },
    }),
    call: lookup("Illinois"),
    text: "invalid forecast data",
    requests: 2,
  },
  {
    title: "disallowed redirect",
    response: Response.redirect("https://example.org/"),
    call: lookup("Illinois"),
    text: "unavailable",
    requests: 2,
  },
])("$title never creates a presentation", async ({ response, call, text, requests }) => {
  const { urls, tools } = provider(response)
  const registry = Tool.registry(tools)
  const prepared = registry.prepare(call.name, JSON.stringify(call.arguments))
  if ("error" in prepared) throw new Error(prepared.error)
  expect(prepared.resources).toEqual(["localhost", "127.0.0.1"])
  const result = await registry.execute(prepared, { runID: "run_test", callID: "call_test", step: 1 })
  expect(result.output).toContain(text)
  expect(result.visual).toBeUndefined()
  expect(urls).toHaveLength(requests)
})

test.each([
  { title: "model asks for clarification", next: null },
  { title: "later ambiguous lookup", next: lookup(null) },
  { title: "later invalid arguments", next: lookup("Illinois", "") },
  { title: "second forecast", next: lookup("Massachusetts") },
])("$title leaves the completed run as text only", async ({ next }) => {
  const { tools } = provider()
  const store = Store.memory()
  const answer = next ? "No single visual answer is available. Please try again." : "Which day matters most to you?"
  const engine = Engine.create({
    store,
    model: ScriptedModel.create([
      { calls: [lookup("Illinois")] },
      ...(next ? [{ calls: [next] }] : []),
      { text: next ? Presentation.USE : answer },
    ]).model,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 500,
    agents: Agent.registry([Agent.define({ name: "test", description: "", prompt: "", tools })]),
  })
  const run = await engine.run({ task: "Weather" })
  expect(Run.Info.parse(await store.get(run.runID))).toMatchObject({ status: "completed", answer })
  expect((await store.get(run.runID))?.presentation).toBeUndefined()
  const end = (await store.events(run.runID)).at(-1)
  expect(end).toMatchObject({ type: "run.finished", answer })
  expect(end?.type === "run.finished" && end.presentation).toBeUndefined()
})

test("a host restriction on weather_forecast denies both requests despite global allow", async () => {
  const { tools, urls } = provider()
  const engine = Engine.create({
    store: Store.memory(),
    model: ScriptedModel.create([{ calls: [lookup("Illinois")] }, { text: "Lookup denied." }]).model,
    ruleset: {
      "*": "allow",
      weather_forecast: { localhost: "allow", "127.0.0.1": "deny" },
    },
    permissionTimeoutMs: 500,
    agents: Agent.registry([Agent.define({ name: "test", description: "", prompt: "", tools })]),
  })
  const run = await engine.run({ task: "Weather" })
  expect(run.toolErrors).toBe(1)
  expect(run.presentation).toBeUndefined()
  expect(urls).toHaveLength(0)
  expect((await engine.store.events(run.runID)).find((event) => event.type === "tool.finished")).toMatchObject({
    output: expect.stringContaining("permission policy does not allow"),
  })
})

test.each([
  { city: "Paris", region: "Ile-de-France", admin1: "Île-de-France Region", latitude: 48.85, extras: 30 },
  { city: "Bordeaux", region: "Nouvelle-Aquitaine", admin1: "New Aquitaine", latitude: 44.84, extras: 3 },
])(
  "$city accepts the provider's region alias and ignores prefix matches",
  async ({ city, region, admin1, latitude, extras }) => {
    const exact = { id: 1, name: city, admin1, country: "France", country_code: "FR", latitude, longitude: 2.35 }
    const results = [
      { ...exact, id: 2, name: `${city} Airport`, feature_code: "AIRP", latitude: 1 },
      { ...exact, id: 3, country_code: "US", latitude: 2 },
      exact,
      ...Array.from({ length: extras }, (_, index) => ({
        ...exact,
        id: 4 + index,
        name: `${city} ${index}`,
        feature_code: "PPL",
        postcodes: Array.from({ length: 100 }, (_, code) => String(75000 + code)),
      })),
    ]
    const { urls, tools } = provider(undefined, (url) => {
      expect(url.searchParams.get("name")).toBe(`${city}, ${region}`)
      expect(url.searchParams.get("countryCode")).toBe("FR")
      return Response.json({ results: results.slice(0, Number(url.searchParams.get("count"))) })
    })
    const registry = Tool.registry(tools)
    const prepared = registry.prepare("weather_forecast", JSON.stringify({ city, region, countryCode: "FR" }))
    if ("error" in prepared) throw new Error(prepared.error)
    const result = await registry.execute(prepared, { runID: "run_test", callID: "call_test", step: 1 })
    expect(result.visual?.fallback).toContain(`Weather for ${city}, ${admin1}, France`)
    expect(urls[1]?.searchParams.get("latitude")).toBe(String(latitude))
  },
)

test("a provider page at its cap cannot establish uniqueness even with one exact match", async () => {
  const { tools, urls } = provider(undefined, (url) =>
    Response.json({
      results: Array.from({ length: Number(url.searchParams.get("count")) }, (_, index) =>
        index === 0 ? springfield : { ...springfield, name: `Springfield ${index}` },
      ),
    }),
  )
  const registry = Tool.registry(tools)
  const call = lookup(null)
  const prepared = registry.prepare(call.name, JSON.stringify(call.arguments))
  if ("error" in prepared) throw new Error(prepared.error)
  const result = await registry.execute(prepared, { runID: "run_test", callID: "call_test", step: 1 })
  expect(result.output).toContain("Multiple possible locations")
  expect(result.visual).toBeUndefined()
  expect(urls).toHaveLength(1)
})
