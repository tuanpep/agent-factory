export * as Expenses from "./expenses"

import type { Rates } from "../rates"

export interface Row {
  date: string
  item: string
  amount: number
  currency: string
}

export function parse(csv: string): Row[] {
  return csv
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split(","))
    .filter((cells) => cells.length >= 4)
    .map((cells) => ({
      date: cells[0]!.trim(),
      item: cells[1]!.trim(),
      amount: Number(cells[2]),
      currency: cells[3]!.trim().toUpperCase(),
    }))
}

/** Ground truth, computed in code with the same rates the agent uses. */
export async function totals(rows: Row[], rates: Rates.Provider) {
  const converted = await Promise.all(
    rows.map(async (row) => {
      const rate = row.currency === "USD" ? 1 : (await rates.rate(row.currency, "USD", row.date)).rate
      return { month: row.date.slice(0, 7), usd: Math.round(row.amount * rate * 100) / 100 }
    }),
  )
  const byMonth = converted.reduce(
    (map, row) => map.set(row.month, (map.get(row.month) ?? 0) + row.usd),
    new Map<string, number>(),
  )
  const top = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0]
  return { total: converted.reduce((sum, row) => sum + row.usd, 0), byMonth, topMonth: top?.[0] ?? "" }
}
export type Totals = Awaited<ReturnType<typeof totals>>

export function monthName(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" })
}

/** Every number written in a text, with thousands separators removed. */
export function numbers(text: string) {
  return [...text.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)].map((match) => Number(match[0].replace(/,/g, "")))
}
