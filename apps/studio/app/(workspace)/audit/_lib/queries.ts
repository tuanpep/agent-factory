"use client";

import type { Audit } from "@xone/contracts/audit";

import { client } from "@/app/_lib/client";

export async function fetchToolboxCalls(query: Audit.Query) {
  return client.audit.toolboxCalls(query);
}
