import { expect, test } from "bun:test"

import { Config } from "../src/config"

test("no environment variable may fill registry settings unless xone.json lists it", () => {
  expect(Config.Info.parse({}).registry).toEqual({ allowEnv: [] })
  expect(Config.Info.parse({ registry: { allowEnv: ["FLIGHTS_TOKEN"] } }).registry.allowEnv).toEqual(["FLIGHTS_TOKEN"])
  expect(Config.Info.safeParse({ registry: { allowEnv: ["not a name"] } }).success).toBe(false)
})
