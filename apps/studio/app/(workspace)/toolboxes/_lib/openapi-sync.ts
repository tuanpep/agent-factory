import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";

import { client } from "@/app/_lib/client";

type SyncMethod = (
  toolboxID: string,
  sourceID: string,
  input: Api.SyncInput,
) => Promise<Api.SyncResult>;

/** Re-reads a document into a saved openapi source and returns the saved draft plus the operation diff. */
export async function syncOpenApiSource(
  toolboxID: string,
  sourceID: string,
  input: Api.SyncInput,
): Promise<Api.SyncResult> {
  const sync = (
    client.toolbox as typeof client.toolbox & { syncSource?: SyncMethod }
  ).syncSource;
  if (typeof sync === "function") {
    return sync(toolboxID, sourceID, input);
  }
  const route = Api.routes.toolbox.sync;
  const response = await fetch(Api.path(route.path, { toolboxID, sourceID }), {
    method: route.method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const body = ErrorBody.Info.safeParse(
      await response.json().catch(() => undefined),
    );
    throw new Client.Error(
      response.status,
      body.success
        ? body.data.error.message
        : `${response.status} ${response.statusText}`,
      body.success ? body.data.error.fields : undefined,
      body.success ? body.data.error.current : undefined,
    );
  }
  return route.response.parse(await response.json());
}

/** Parses pasted or uploaded OpenAPI JSON text; issues are translation codes. */
export function parseOpenApiDocument(
  text: string,
): { document: unknown } | { error: "empty" | "json" } {
  if (!text.trim()) return { error: "empty" };
  try {
    return { document: JSON.parse(text) };
  } catch {
    return { error: "json" };
  }
}

export type SyncChangeKind = "added" | "removed" | "changed";

export function syncChangeKind(change: Api.SyncChange): SyncChangeKind {
  if (change.before === null) return "added";
  if (change.after === null) return "removed";
  return "changed";
}
