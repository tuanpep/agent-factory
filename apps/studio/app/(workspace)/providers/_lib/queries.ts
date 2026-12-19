"use client";

import type { Provider } from "@xone/contracts/provider";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadProviders = () => client.provider.list();

export function useProviders() {
  return useResource<Provider.Info[]>(Keys.provider.list, loadProviders);
}

export async function createProvider(input: Provider.CreateInput) {
  const saved = await client.provider.create(input);
  invalidateEvent("provider.saved");
  return saved;
}

export async function updateProvider(id: string, input: Provider.UpdateInput) {
  const saved = await client.provider.update(id, input);
  invalidateEvent("provider.saved");
  return saved;
}

export async function removeProvider(id: string): Promise<void> {
  await client.provider.remove(id);
  invalidateEvent("provider.deleted");
}
