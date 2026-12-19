"use client";

import type { Registry } from "@xone/contracts/registry";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

export type CeilingData = {
  ceiling: Registry.Ceiling;
  policies: Registry.Summary[];
};

const loadCeiling = async (): Promise<CeilingData> => {
  const [ceiling, policies] = await Promise.all([
    client.settings.ceiling(),
    client.registry.list({ kind: "policy" }),
  ]);
  return { ceiling, policies };
};

export function useCeiling() {
  return useResource<CeilingData>(Keys.settings.ceiling, loadCeiling);
}

export async function saveCeiling(input: Registry.Ceiling) {
  const saved = await client.settings.setCeiling(input);
  invalidateEvent("settings.ceilingSaved");
  return saved;
}
