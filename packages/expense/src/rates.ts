export * as Rates from "./rates"

import { Tool } from "@xone/agent/tool"

export interface Quote {
  rate: number
  /** The date the rate is actually from: a weekend falls back to the previous working day. */
  date: string
}

/** The exchange-rate port the currency tool and the eval truth both use. */
export interface Provider {
  currencies(): Promise<Record<string, string>>
  rate(from: string, to: string, date: string | null): Promise<Quote>
}

/** Everything a run looked up, so a cassette can replay it offline. */
export interface Recording {
  currencies: Record<string, string>
  quotes: Record<string, Quote>
}

const key = (from: string, to: string, date: string | null) => `${date ?? "latest"}:${from}:${to}`

/**
 * European Central Bank reference rates from Frankfurter. No key needed. Past rates never change, so each
 * (date, pair) is fetched once per process; failed lookups are not cached.
 */
export function frankfurter(options: { baseUrl?: string } = {}): Provider {
  const baseUrl = options.baseUrl ?? "https://api.frankfurter.dev/v1"
  const quotes = new Map<string, Promise<Quote>>()
  const state: { currencies?: Promise<Record<string, string>> } = {}

  return {
    currencies() {
      state.currencies ??= get<Record<string, string>>(`${baseUrl}/currencies`)
      state.currencies.catch(() => (state.currencies = undefined))
      return state.currencies
    },
    rate(from, to, date) {
      const cached = quotes.get(key(from, to, date))
      if (cached) return cached
      const quote = get<{ date: string; rates: Record<string, number> }>(
        `${baseUrl}/${date ?? "latest"}?${new URLSearchParams({ base: from, symbols: to })}`,
      ).then((body) => {
        const rate = body.rates[to]
        if (typeof rate !== "number") throw new Tool.Error(`No ${from} to ${to} rate for ${date ?? "today"}.`)
        return { rate, date: body.date }
      })
      quotes.set(key(from, to, date), quote)
      quote.catch(() => quotes.delete(key(from, to, date)))
      return quote
    },
  }
}

/** Wraps a provider and keeps every answer, for writing into a cassette. */
export function record(provider: Provider) {
  const recording: Recording = { currencies: {}, quotes: {} }
  return {
    recording,
    provider: {
      async currencies() {
        recording.currencies = await provider.currencies()
        return recording.currencies
      },
      async rate(from, to, date) {
        const quote = await provider.rate(from, to, date)
        recording.quotes[key(from, to, date)] = quote
        return quote
      },
    } satisfies Provider,
  }
}

/** Answers only from a recording: no network. A lookup that was never recorded is a tool error. */
export function fixture(recording: Recording): Provider {
  return {
    currencies: async () => recording.currencies,
    async rate(from, to, date) {
      const quote = recording.quotes[key(from, to, date)]
      if (!quote)
        throw new Tool.Error(`No recorded ${from} to ${to} rate for ${date ?? "today"}. Record the cassette again.`)
      return quote
    },
  }
}

async function get<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => {
    throw new Tool.Error("The exchange-rate service could not be reached. Try again in a moment.")
  })
  if (!response.ok)
    throw new Tool.Error(`The exchange-rate service answered ${response.status}. Try again or tell the user.`)
  return response.json() as Promise<T>
}
