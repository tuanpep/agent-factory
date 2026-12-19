"use client";

import type { Secret } from "@xone/contracts/secret";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadSecrets = () => client.secret.list();

export function useSecrets() {
  return useResource<Secret.Metadata[]>(Keys.secret.list, loadSecrets);
}

export async function putSecret(name: string, input: Secret.PutInput) {
  const saved = await client.secret.put(name, input);
  invalidateEvent("secret.saved");
  return saved;
}

export async function removeSecret(name: string): Promise<void> {
  await client.secret.remove(name);
  invalidateEvent("secret.deleted");
}
