export * as Weather from "./weather"

import { Tool } from "@xone/agent/tool"
import { z } from "zod"

/** One day's weather, or the conditions right now when `date` is null. Units: °C, mm, km/h. */
export interface Report {
  place: string
  latitude: number
  longitude: number
  timezone: string
  date: string | null
  current?: {
    time: string
    temperature: number
    feelsLike: number
    humidity: number
    precipitation: number
    windSpeed: number
    conditions: string
  }
  day?: {
    date: string
    conditions: string
    temperatureMax: number
    temperatureMin: number
    precipitation: number
  }
}

/** The weather port the tool uses. `date` null means now. */
export interface Provider {
  lookup(place: string, date: string | null): Promise<Report>
}

/** Everything a run looked up, so a cassette can replay it offline. */
export interface Recording {
  reports: Record<string, Report>
}

/** The forecast endpoint keeps about three months of past days and forecasts 16 days ahead. */
const PAST_DAYS = 90
export const FORECAST_DAYS = 16

const key = (place: string, date: string | null) => `${date ?? "now"}:${place.trim().toLowerCase()}`

const Geocoding = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        country_code: z.string().optional(),
        admin1: z.string().optional(),
      }),
    )
    .optional(),
})

const Forecast = z.object({
  timezone: z.string(),
  current: z
    .object({
      time: z.string(),
      temperature_2m: z.number(),
      apparent_temperature: z.number(),
      relative_humidity_2m: z.number(),
      precipitation: z.number(),
      weather_code: z.number(),
      wind_speed_10m: z.number(),
    })
    .optional(),
  daily: z
    .object({
      time: z.array(z.string()),
      weather_code: z.array(z.number().nullable()),
      temperature_2m_max: z.array(z.number().nullable()),
      temperature_2m_min: z.array(z.number().nullable()),
      precipitation_sum: z.array(z.number().nullable()),
    })
    .optional(),
})

/** `get_weather`, answered by one weather provider. */
export function tools(provider: Provider) {
  return [
    Tool.define({
      name: "get_weather",
      readOnly: true,
      description:
        "Get the weather for a city: current conditions, or one day's summary (conditions, high and low in °C, " +
        `precipitation in mm). Works for past days and up to ${FORECAST_DAYS - 1} days ahead. ` +
        "Pass null as date for the weather right now. The result names the place it matched: tell the user if it " +
        "differs from what they meant.",
      parameters: {
        type: "object",
        properties: {
          location: { type: "string", description: "City name, optionally with country, e.g. Tokyo or Paris, France." },
          date: {
            type: ["string", "null"],
            description: "Day to look up, YYYY-MM-DD, or null for the current weather.",
          },
        },
        required: ["location", "date"],
        additionalProperties: false,
      },
      input: z.object({
        location: z.string().trim().min(1, "location must not be empty"),
        date: z.iso.date("date must look like YYYY-MM-DD").nullable().optional(),
      }),
      async execute(input) {
        const day = input.date ?? null
        const last = shift(new Date().toISOString().slice(0, 10), FORECAST_DAYS - 1)
        if (day && day > last) throw new Tool.Error(`'${day}' is too far ahead. Forecasts reach ${last} at most.`)
        return JSON.stringify(await provider.lookup(input.location, day))
      },
    }),
  ]
}

/**
 * Open-Meteo: forecasts, recent days and historical archive. No key needed. A place name is geocoded first and the
 * best match is used. Past days never change, so each (date, place) is fetched once per process.
 */
export function openMeteo(
  options: { forecastUrl?: string; archiveUrl?: string; geocodingUrl?: string } = {},
): Provider {
  const forecastUrl = options.forecastUrl ?? "https://api.open-meteo.com/v1/forecast"
  const archiveUrl = options.archiveUrl ?? "https://archive-api.open-meteo.com/v1/archive"
  const geocodingUrl = options.geocodingUrl ?? "https://geocoding-api.open-meteo.com/v1/search"
  const reports = new Map<string, Promise<Report>>()

  async function fetchReport(place: string, date: string | null): Promise<Report> {
    // The search takes a bare name, so anything after the comma picks among the places that share it.
    const [name = place, ...hints] = place.split(",").map((part) => part.trim())
    const search = new URLSearchParams({ name, count: "10", language: "en", format: "json" })
    const matches = Geocoding.parse(await get(`${geocodingUrl}?${search}`)).results ?? []
    const match = matches.find((candidate) => {
      const names = [candidate.admin1, candidate.country, candidate.country_code].map((part) => part?.toLowerCase())
      return hints.every((hint) => names.includes(hint.toLowerCase()))
    })
    if (!match) throw new Tool.Error(`No place called '${place}' was found. Try a city name, e.g. "Tokyo".`)

    const today = new Date().toISOString().slice(0, 10)
    const url = date && date < shift(today, -PAST_DAYS) ? archiveUrl : forecastUrl
    const params = new URLSearchParams({
      latitude: String(match.latitude),
      longitude: String(match.longitude),
      timezone: "auto",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum",
      ...(date
        ? { start_date: date, end_date: date }
        : {
            current:
              "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
            forecast_days: "1",
          }),
    })
    const body = Forecast.parse(await get(`${url}?${params}`))
    const daily = body.daily
    const max = daily?.temperature_2m_max[0]
    const min = daily?.temperature_2m_min[0]
    if (date && (max == null || min == null)) throw new Tool.Error(`No weather data for ${place} on ${date} yet.`)

    return {
      place: [match.name, match.admin1, match.country]
        .filter((part, index, all) => part && all.indexOf(part) === index)
        .join(", "),
      latitude: match.latitude,
      longitude: match.longitude,
      timezone: body.timezone,
      date,
      ...(body.current
        ? {
            current: {
              time: body.current.time,
              temperature: body.current.temperature_2m,
              feelsLike: body.current.apparent_temperature,
              humidity: body.current.relative_humidity_2m,
              precipitation: body.current.precipitation,
              windSpeed: body.current.wind_speed_10m,
              conditions: describe(body.current.weather_code),
            },
          }
        : {}),
      ...(daily && max != null && min != null
        ? {
            day: {
              date: daily.time[0] ?? date ?? today,
              conditions: describe(daily.weather_code[0] ?? -1),
              temperatureMax: max,
              temperatureMin: min,
              precipitation: daily.precipitation_sum[0] ?? 0,
            },
          }
        : {}),
    }
  }

  return {
    lookup(place, date) {
      // "Now" changes, so only dated lookups are cached.
      if (!date) return fetchReport(place, date)
      const cached = reports.get(key(place, date))
      if (cached) return cached
      const report = fetchReport(place, date)
      reports.set(key(place, date), report)
      report.catch(() => reports.delete(key(place, date)))
      return report
    },
  }
}

/** Wraps a provider and keeps every answer, for writing into a cassette. */
export function record(provider: Provider) {
  const recording: Recording = { reports: {} }
  return {
    recording,
    provider: {
      async lookup(place, date) {
        const report = await provider.lookup(place, date)
        recording.reports[key(place, date)] = report
        return report
      },
    } satisfies Provider,
  }
}

/** Answers only from a recording: no network. A lookup that was never recorded is a tool error. */
export function fixture(recording: Recording): Provider {
  return {
    async lookup(place, date) {
      const report = recording.reports[key(place, date)]
      if (!report)
        throw new Tool.Error(`No recorded weather for ${place} on ${date ?? "now"}. Record the cassette again.`)
      return report
    },
  }
}

/** Adds days to a YYYY-MM-DD date. */
export function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
}

/** WMO weather interpretation codes, as Open-Meteo documents them. */
function describe(code: number) {
  const codes: Record<number, string> = {
    0: "clear sky",
    1: "mainly clear",
    2: "partly cloudy",
    3: "overcast",
    45: "fog",
    48: "depositing rime fog",
    51: "light drizzle",
    53: "moderate drizzle",
    55: "dense drizzle",
    56: "light freezing drizzle",
    57: "dense freezing drizzle",
    61: "slight rain",
    63: "moderate rain",
    65: "heavy rain",
    66: "light freezing rain",
    67: "heavy freezing rain",
    71: "slight snow",
    73: "moderate snow",
    75: "heavy snow",
    77: "snow grains",
    80: "slight rain showers",
    81: "moderate rain showers",
    82: "violent rain showers",
    85: "slight snow showers",
    86: "heavy snow showers",
    95: "thunderstorm",
    96: "thunderstorm with slight hail",
    99: "thunderstorm with heavy hail",
  }
  return codes[code] ?? "unknown"
}

async function get(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => {
    throw new Tool.Error("The weather service could not be reached. Try again in a moment.")
  })
  if (!response.ok) throw new Tool.Error(`The weather service answered ${response.status}. Try again or tell the user.`)
  return response.json()
}
