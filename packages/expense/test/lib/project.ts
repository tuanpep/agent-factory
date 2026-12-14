import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"

import { Rates } from "../../src/rates"
import { Weather } from "@xone/tools/weather"

/** A temporary project: xone.json plus a workspace with a small expenses file. Use with `await using`. */
export async function tmpProject(xone: object = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-"))
  await Bun.write(path.join(directory, "xone.json"), JSON.stringify(xone))
  await Bun.write(
    path.join(directory, "workspace", "expenses.csv"),
    "date,item,amount,currency\n2026-10-03,Hotel,32400,JPY\n2026-11-08,Taxi,450,THB\n",
  )
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  return { directory, config, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}

/** Recorded rates for the project above: 2026-10-03 is a Saturday, so it falls back to Friday. */
export const rates = Rates.fixture({
  currencies: { JPY: "Japanese Yen", THB: "Thai Baht", USD: "US Dollar" },
  quotes: {
    "2026-10-03:JPY:USD": { rate: 0.0065, date: "2026-10-02" },
    "2026-11-08:THB:USD": { rate: 0.028, date: "2026-11-06" },
  },
})

/** No recorded weather: the expense tasks never ask for it. The weather tool is tested in @xone/tools. */
export const weather = Weather.fixture({ reports: {} })
