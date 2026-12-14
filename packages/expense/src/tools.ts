export * as Tools from "./tools"

import { Tool } from "@xone/agent/tool"
import { Files } from "@xone/tools/files"
import { Notes } from "@xone/tools/notes"
import { Time } from "@xone/tools/time"
import { z } from "zod"

import type { Rates } from "./rates"
import { Weather } from "./weather"

/** The expense assistant's toolset, bound to one workspace folder, one rates provider and one weather provider. */
export function all(options: { workspaceDir: string; rates: Rates.Provider; weather: Weather.Provider }) {
  return [
    convertCurrency(options.rates),
    getWeather(options.weather),
    ...Files.tools({ workspaceDir: options.workspaceDir }),
    ...Time.tools(),
    ...Notes.tools({ workspaceDir: options.workspaceDir }),
  ]
}

function convertCurrency(rates: Rates.Provider) {
  return Tool.define({
    name: "convert_currency",
    readOnly: true,
    description:
      "Convert an amount of money from one currency to another at the European Central Bank reference rate. " +
      "Use it for every currency conversion: never estimate a rate yourself. " +
      "Pass the date the money was spent to use that day's rate; pass null for today's rate. " +
      "Weekends and holidays have no rate, so the result says which earlier date's rate was used: tell the user.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Amount in the source currency, greater than 0." },
        from: { type: "string", description: "ISO 4217 code of the source currency, e.g. JPY." },
        to: { type: "string", description: "ISO 4217 code of the target currency, e.g. USD." },
        date: {
          type: ["string", "null"],
          description: "Day the money was spent, YYYY-MM-DD, or null for the latest rate.",
        },
      },
      required: ["amount", "from", "to", "date"],
      additionalProperties: false,
    },
    input: z.object({
      amount: z.number().positive("amount must be a positive number"),
      from: z.string().trim().toUpperCase(),
      to: z.string().trim().toUpperCase(),
      date: z.iso.date("date must look like YYYY-MM-DD").nullable().optional(),
    }),
    async execute(input) {
      const supported = await rates.currencies()
      const unsupported = [input.from, input.to].find((code) => !(code in supported))
      if (unsupported) {
        throw new Tool.Error(
          `Currency '${unsupported}' is not supported. Use an ISO code such as ${Object.keys(supported).slice(0, 8).join(", ")}.`,
        )
      }
      const day = input.date ?? null
      if (day && day > new Date().toISOString().slice(0, 10)) {
        throw new Tool.Error(`'${day}' is in the future. Rates exist only for past days.`)
      }
      const quote =
        input.from === input.to
          ? { rate: 1, date: day ?? new Date().toISOString().slice(0, 10) }
          : await rates.rate(input.from, input.to, day)
      return JSON.stringify({
        amount: input.amount,
        from: input.from,
        converted: Math.round(input.amount * quote.rate * 100) / 100,
        to: input.to,
        rate: quote.rate,
        rateDate: quote.date,
        ...(day && quote.date !== day ? { note: `No rate on ${day}; used the rate from ${quote.date}.` } : {}),
      })
    },
  })
}

function getWeather(weather: Weather.Provider) {
  return Tool.define({
    name: "get_weather",
    readOnly: true,
    description:
      "Get the weather for a city: current conditions, or one day's summary (conditions, high and low in °C, " +
      `precipitation in mm). Works for past days and up to ${Weather.FORECAST_DAYS - 1} days ahead. ` +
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
      const last = Weather.shift(new Date().toISOString().slice(0, 10), Weather.FORECAST_DAYS - 1)
      if (day && day > last) throw new Tool.Error(`'${day}' is too far ahead. Forecasts reach ${last} at most.`)
      return JSON.stringify(await weather.lookup(input.location, day))
    },
  })
}
