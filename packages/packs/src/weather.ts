export * as WeatherPack from "./weather"

import { Pack } from "@xone/agent/pack"
import { Tool } from "@xone/agent/tool"
import { Weather } from "@xone/contracts/weather"
import { Http } from "@xone/tools/http"
import { z } from "zod"

const GEOCODING_ORIGIN = "https://geocoding-api.open-meteo.com"
const FORECAST_ORIGIN = "https://api.open-meteo.com"
// Search up to the provider's maximum, then refuse to infer uniqueness from a full page.
const LIMIT = 100
const MAX_BYTES = 96 * 1024
const name = z.string().trim().min(1).max(100)
const query = name.refine((value) => !value.includes(","), "Provide city and region separately.")
const countryCode = z.string().regex(/^[A-Z]{2}$/)
const input = z.strictObject({
  city: query.min(2).describe("Place name or postal code, without a region or country."),
  region: query.nullable().describe("State, province or first-level region name or abbreviation, if known."),
  countryCode: countryCode.nullable().describe("Two-letter uppercase country code, if known."),
})

const places = z
  .object({
    error: z.literal(false).optional(),
    generationtime_ms: z.number().optional(),
    results: z
      .array(
        z.object({
          name,
          admin1: name.optional(),
          country: name.optional(),
          country_code: countryCode.optional(),
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          postcodes: z.array(z.string()).optional(),
        }),
      )
      .max(LIMIT)
      .optional(),
  })
  .refine((data) => data.results !== undefined || data.generationtime_ms !== undefined)

const forecast = z.object({
  error: z.literal(false).optional(),
  timezone: Weather.Timezone,
  current_units: z.object({
    time: z.literal("iso8601"),
    temperature_2m: z.literal("°C"),
    apparent_temperature: z.literal("°C"),
    wind_speed_10m: z.literal("km/h"),
  }),
  current: z.object({
    time: Weather.LocalTime,
    temperature_2m: Weather.Temperature.nullable(),
    apparent_temperature: Weather.Temperature.nullable(),
    wind_speed_10m: Weather.Wind.nullable(),
  }),
  daily_units: z.object({
    time: z.literal("iso8601"),
    temperature_2m_max: z.literal("°C"),
    temperature_2m_min: z.literal("°C"),
    precipitation_probability_max: z.literal("%"),
  }),
  daily: z.object({
    time: three(z.iso.date()),
    temperature_2m_max: three(Weather.Temperature.nullable()),
    temperature_2m_min: three(Weather.Temperature.nullable()),
    precipitation_probability_max: three(Weather.Probability.nullable()),
  }),
})

export interface Options {
  /** Base origins for the two Open-Meteo services. Tests point them at a local server. */
  geocodingOrigin?: string
  forecastOrigin?: string
  /** Operator-managed internal destination approvals, read live from the admin setting. */
  approvedInternalHosts?: () => readonly string[]
}

export function create(options: Options = {}): Pack.Info {
  const geocodingOrigin = options.geocodingOrigin ?? GEOCODING_ORIGIN
  const forecastOrigin = options.forecastOrigin ?? FORECAST_ORIGIN
  const hosts = [new URL(geocodingOrigin).hostname, new URL(forecastOrigin).hostname]
  const http = Tool.registry(
    Http.tools({
      allowHosts: hosts,
      maxBytes: MAX_BYTES,
      approvedInternalHosts: options.approvedInternalHosts,
    }),
  )
  return Pack.define({
    name: "weather",
    description: "Look up current conditions and a 3-day Open-Meteo forecast for a single location.",
    options: z.strictObject({}),
    tools: () => [
      Tool.define({
        name: "weather_forecast",
        readOnly: true,
        timeoutMs: 15_000,
        description:
          "Look up current weather and three local days in metric units for one place. Use only location details the user provided or confirmed. If the result is ambiguous, ask the user to clarify rather than choosing a match. Use only the returned values in the text answer.",
        input,
        resources: () => [...hosts],
        async execute({ city, region, countryCode }, context) {
          const search = new URLSearchParams({ name: region ? `${city}, ${region}` : city, count: String(LIMIT) })
          if (countryCode) search.set("countryCode", countryCode)
          const { results = [] } = await read(geocodingOrigin, "search", search, places, context)
          // Open-Meteo applies the region filter before limiting results and accepts aliases.
          const matches = results.filter(
            (place) =>
              (!countryCode || place.country_code === countryCode) &&
              (normalized(place.name) === normalized(city) || place.postcodes?.includes(city)),
          )
          if (matches.length > 1 || results.length === LIMIT) {
            const choices = [...new Set(matches.slice(0, 5).map(label))].join("; ")
            return {
              output: `Multiple possible locations. Ask the user to clarify with a region or postal code.${choices ? ` Matches: ${choices}.` : ""}`,
            }
          }
          const [place] = matches
          if (!place) return { output: "No exact location found. Ask for the full place name, region or postal code." }

          const params = new URLSearchParams({
            latitude: String(place.latitude),
            longitude: String(place.longitude),
            timezone: "auto",
            temperature_unit: "celsius",
            wind_speed_unit: "kmh",
            forecast_days: "3",
            current: "temperature_2m,apparent_temperature,wind_speed_10m",
            daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max",
          })
          const { current, daily, timezone } = await read(forecastOrigin, "forecast", params, forecast, context)
          const day = (index: 0 | 1 | 2) => ({
            date: daily.time[index],
            high: daily.temperature_2m_max[index] ?? undefined,
            low: daily.temperature_2m_min[index] ?? undefined,
            probability: daily.precipitation_probability_max[index] ?? undefined,
          })
          const data = Weather.Forecast.safeParse({
            location: label(place),
            timezone,
            current: {
              time: current.time,
              temperature: current.temperature_2m ?? undefined,
              apparent: current.apparent_temperature ?? undefined,
              wind: current.wind_speed_10m ?? undefined,
            },
            days: [day(0), day(1), day(2)],
          })
          if (!data.success) throw new Tool.Error("Open-Meteo returned invalid forecast data. Try again later.")
          return {
            output: `Open-Meteo forecast data (temperatures in °C, wind in km/h, precipitation probability in %, missing values are unavailable): ${JSON.stringify(data.data)}`,
            presentation: Weather.presentation(data.data),
            fallback: summary(data.data),
          }
        },
      }),
    ],
  })

  async function read<T>(
    origin: string,
    endpoint: string,
    params: URLSearchParams,
    schema: z.ZodType<T>,
    context: Tool.Context,
  ) {
    const url = new URL(`/v1/${endpoint}`, origin)
    url.search = params.toString()
    const prepared = http.prepare("http_fetch", JSON.stringify({ url: url.toString() }))
    if ("error" in prepared) throw new Tool.Error(prepared.error)
    const result = await http.execute(prepared, context)
    if (result.isError) throw new Tool.Error(`Open-Meteo ${endpoint} is unavailable. Try again later.`)
    const parsed = schema.safeParse(parseJSON(result.output))
    if (!parsed.success) throw new Tool.Error(`Open-Meteo returned invalid ${endpoint} data. Try again later.`)
    return parsed.data
  }
}

function three<T extends z.ZodType>(value: T) {
  return z.tuple([value, value, value])
}

function summary({ location, timezone, current, days }: Weather.Forecast) {
  const unit = (value: number | undefined, suffix: string) =>
    value === undefined ? "unavailable" : `${value} ${suffix}`
  return [
    `Weather for ${location} (${timezone}, local time).`,
    `Current at ${current.time.replace("T", " ")}: ${unit(current.temperature, "°C")}, feels like ${unit(current.apparent, "°C")}, wind ${unit(current.wind, "km/h")}.`,
    ...days.map(
      ({ date, high, low, probability }) =>
        `- ${date}: high ${unit(high, "°C")}, low ${unit(low, "°C")}, precipitation chance ${unit(probability, "%")}.`,
    ),
    "Source: Open-Meteo.",
  ].join("\n\n")
}

function label(place: { name: string; admin1?: string; country?: string; country_code?: string }) {
  return [...new Set([place.name, place.admin1, place.country ?? place.country_code])].filter(Boolean).join(", ")
}

function normalized(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
}

function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
