export * as Contributed from "./contributed"

import type { Pack } from "@xone/agent/pack"

import { WeatherPack } from "./weather"

/** Every contributed pack the server offers. A new pack is added here, so each one that runs shows up in review. */
export function all(): Pack.Info[] {
  return [WeatherPack.create()]
}
