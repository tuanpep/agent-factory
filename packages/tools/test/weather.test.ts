import { describe, expect, test } from "bun:test"

import { Weather } from "../src/weather"
import { call } from "./lib/project"

/** Recorded weather: Tokyo on the hotel night, and Bangkok right now. */
const weather = Weather.fixture({
  reports: {
    "2026-10-03:tokyo": {
      place: "Tokyo, Japan",
      latitude: 35.6895,
      longitude: 139.69171,
      timezone: "Asia/Tokyo",
      date: "2026-10-03",
      day: {
        date: "2026-10-03",
        conditions: "slight rain",
        temperatureMax: 24.1,
        temperatureMin: 18.3,
        precipitation: 4.2,
      },
    },
    "now:bangkok": {
      place: "Bangkok, Thailand",
      latitude: 13.75398,
      longitude: 100.50144,
      timezone: "Asia/Bangkok",
      date: null,
      current: {
        time: "2026-12-14T14:30",
        temperature: 31.2,
        feelsLike: 34.5,
        humidity: 58,
        precipitation: 0,
        windSpeed: 9.4,
        conditions: "partly cloudy",
      },
    },
  },
})

describe("weather", () => {
  test("get_weather returns one day's summary for a past date", async () => {
    const outcome = await call(Weather.tools(weather), "get_weather", {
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
    const outcome = await call(Weather.tools(weather), "get_weather", { location: "Bangkok", date: null })
    expect(JSON.parse(outcome.output)).toMatchObject({ current: { temperature: 31.2, conditions: "partly cloudy" } })
  })

  test("get_weather refuses dates beyond the forecast range", async () => {
    const date = Weather.shift(new Date().toISOString().slice(0, 10), Weather.FORECAST_DAYS + 5)
    const outcome = await call(Weather.tools(weather), "get_weather", { location: "Tokyo", date })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("too far ahead")
  })

  test("get_weather rejects a malformed date before calling the provider", async () => {
    const outcome = await call(Weather.tools(weather), "get_weather", { location: "Tokyo", date: "03/10/2026" })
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
