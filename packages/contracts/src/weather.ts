export * as Weather from "./weather"

import { z } from "zod"

import type { Presentation } from "./presentation"

export const FORMAT = "openui"
export const LIBRARY = "xone.weather"
export const VERSION = 1
export const COMPONENT = "WeatherCard"

export const LocalTime = z.iso.datetime({ local: true, precision: -1 }).refine((time) => time.length === 16)
export const Timezone = z
  .string()
  .max(80)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/)
export const Temperature = z.number()
export const Wind = z.number().nonnegative()
export const Probability = z.number().min(0).max(100)

const Day = z.strictObject({
  date: z.iso.date(),
  high: Temperature.optional(),
  low: Temperature.optional(),
  probability: Probability.optional(),
})

/** Units are °C, km/h and percent. Dates/times are local; missing values are omitted. */
export const Forecast = z
  .strictObject({
    location: z.string().min(1).max(304),
    timezone: Timezone,
    current: z.strictObject({
      time: LocalTime,
      temperature: Temperature.optional(),
      apparent: Temperature.optional(),
      wind: Wind.optional(),
    }),
    days: z.tuple([Day, Day, Day]),
  })
  .refine(
    ({ current, days: [first, second, third] }) =>
      first.date === current.time.slice(0, 10) &&
      Date.parse(second.date) - Date.parse(first.date) === 86_400_000 &&
      Date.parse(third.date) - Date.parse(second.date) === 86_400_000,
    "Forecast days must start on the local current date and be consecutive.",
  )
  .refine(
    ({ current, days }) =>
      [
        current.temperature,
        current.apparent,
        current.wind,
        ...days.flatMap(({ high, low, probability }) => [high, low, probability]),
      ].some((value) => value !== undefined),
    "At least one weather measurement is required.",
  )
export type Forecast = z.infer<typeof Forecast>

export const Props = z.strictObject({ forecast: Forecast })

export function presentation(forecast: Forecast): Presentation.Info {
  return {
    format: FORMAT,
    library: LIBRARY,
    version: VERSION,
    document: `root = ${COMPONENT}(${JSON.stringify(forecast)})`,
  }
}
