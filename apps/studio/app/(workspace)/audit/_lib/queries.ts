"use client";

import type { Audit } from "@xone/contracts/audit";

import { client } from "@/app/_lib/client";
import { Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadToolboxes = () => client.toolbox.list();

export function useAuditToolboxes() {
  return useResource(Keys.toolbox.list, loadToolboxes);
}

export async function fetchToolboxCalls(query: Audit.Query) {
  return client.audit.toolboxCalls(query);
}
