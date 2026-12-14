import { describe, expect, test } from "bun:test"

import { Tool } from "@xone/agent/tool"

import { Tools } from "../src/tools"
import { Weather } from "../src/weather"
import { rates, tmpProject, weather } from "./lib/project"

async function call(workspaceDir: string, name: string, args: object) {
  const tools = Tool.registry(Tools.all({ workspaceDir, rates, weather }))
  const prepared = tools.prepare(name, JSON.stringify(args))
  if ("error" in prepared) return Tool.failure(prepared.error)
  return tools.execute(prepared, { runID: "run_1", callID: "c1" })
}

describe("expense tools", () => {
  test("Tools.all keeps the same tool names", async () => {
    await using project = await tmpProject()
    const names = Tools.all({ workspaceDir: project.config.workspaceDir, rates, weather }).map((tool) => tool.name)
    expect(names).toEqual([
      "convert_currency",
      "get_weather",
      "list_files",
      "read_file",
      "write_file",
      "get_current_time",
      "save_note",
      "read_notes",
    ])
  })

  test("convert_currency reports the weekend fallback date", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "convert_currency", {
      amount: 32400,
      from: "jpy",
      to: "USD",
      date: "2026-10-03",
    })
    expect(JSON.parse(outcome.output)).toMatchObject({ converted: 210.6, rateDate: "2026-10-02" })
  })

  test("convert_currency rejects unsupported currencies with a hint", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "convert_currency", {
      amount: 500000,
      from: "VND",
      to: "USD",
      date: null,
    })
    expect(outcome.output).toContain("Currency 'VND' is not supported")
  })

  test("get_weather returns one day's summary for a past date", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "get_weather", {
      location: "Tokyo",
      date: "2026-10-03",
    })
    expect(outcome.isError).toBe(false)
    expect(JSON.parse(outcome.output)).toMatchObject({
      place: "Tokyo, Japan",
      day: { conditions: "slight rain", temperatureMax: 24.1, temperatureMin: 18.3 },
    })
  })

  test("get_weather with a null date returns current conditions", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "get_weather", { location: "Bangkok", date: null })
    expect(JSON.parse(outcome.output)).toMatchObject({ current: { temperature: 31.2, conditions: "partly cloudy" } })
  })

  test("get_weather refuses dates beyond the forecast range", async () => {
    await using project = await tmpProject()
    const date = Weather.shift(new Date().toISOString().slice(0, 10), Weather.FORECAST_DAYS + 5)
    const outcome = await call(project.config.workspaceDir, "get_weather", { location: "Tokyo", date })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("too far ahead")
  })

  test("get_weather rejects a malformed date before calling the provider", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "get_weather", { location: "Tokyo", date: "03/10/2026" })
    expect(outcome.output).toContain("date must look like YYYY-MM-DD")
  })

  test("the country after the comma picks among places with the same name", async () => {
    const day = { time: ["2026-10-03"], weather_code: [0], precipitation_sum: [0] }
    await using server = Bun.serve({
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname === "/search"
          ? Response.json({
              results: [
                { name: "London", latitude: 51.5, longitude: -0.1, country: "United Kingdom" },
                { name: "London", latitude: 43, longitude: -81.2, country: "Canada" },
              ],
            })
          : Response.json({
              timezone: "UTC",
              daily: { ...day, temperature_2m_max: [10], temperature_2m_min: [2] },
            }),
    })
    const provider = Weather.openMeteo({
      geocodingUrl: `${server.url}search`,
      forecastUrl: `${server.url}forecast`,
      archiveUrl: `${server.url}forecast`,
    })
    expect((await provider.lookup("London, Canada", "2026-10-03")).place).toBe("London, Canada")
    expect((await provider.lookup("London", "2026-10-03")).place).toBe("London, United Kingdom")
    await expect(provider.lookup("London, Japan", "2026-10-03")).rejects.toThrow("No place called")
  })
})
