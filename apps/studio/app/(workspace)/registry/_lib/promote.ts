import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import { Registry } from "@xone/contracts/registry";
import { z } from "zod";

/** Labels on the wire until Item grows an official field; empty when none. */
export const ItemLabels = z.record(z.string(), z.number().int().positive());
export type ItemLabels = z.infer<typeof ItemLabels>;

const DEFAULT_LABELS = ["production", "staging"] as const;

/** Always offer production and staging, then any other labels already set on the item. */
export function labelNames(labels: ItemLabels): string[] {
  const ordered: string[] = [...DEFAULT_LABELS];
  for (const name of Object.keys(labels).sort()) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  return ordered;
}

async function readError(response: Response): Promise<never> {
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

async function requestJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) return readError(response);
  return schema.parse(await response.json());
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

/** Read labels from the raw item payload (Item schema still strips them). */
export async function fetchItemLabels(itemID: string): Promise<ItemLabels> {
  const response = await fetch(
    Api.path(Api.routes.registry.get.path, { itemID }),
  );
  if (!response.ok) return readError(response);
  const body: unknown = await response.json();
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }
  const raw = (body as { labels?: unknown }).labels;
  const parsed = ItemLabels.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

export function runRegistryChecks(itemID: string): Promise<Registry.Check[]> {
  const route = Api.routes.registry.checks;
  return requestJson(
    Api.path(route.path, { itemID }),
    route.response,
    jsonInit(route.method),
  );
}

export function getLabelGate(
  itemID: string,
  label: string,
): Promise<Registry.LabelGate> {
  const route = Api.routes.registry.getLabelGate;
  return requestJson(Api.path(route.path, { itemID, label }), route.response);
}

export function setLabelGate(
  itemID: string,
  label: string,
  gate: Registry.LabelGate,
): Promise<Registry.LabelGate> {
  const route = Api.routes.registry.labelGate;
  return requestJson(
    Api.path(route.path, { itemID, label }),
    route.response,
    jsonInit(route.method, gate),
  );
}

export async function promoteLabel(
  itemID: string,
  label: string,
  input: Registry.PromoteInput,
): Promise<{ item: Registry.Item; labels: ItemLabels }> {
  const route = Api.routes.registry.promote;
  const response = await fetch(Api.path(route.path, { itemID, label }), {
    method: route.method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) return readError(response);
  const body: unknown = await response.json();
  const item = route.response.parse(body);
  const labels =
    body !== null && typeof body === "object" && !Array.isArray(body)
      ? ItemLabels.safeParse((body as { labels?: unknown }).labels ?? {})
          .success
        ? ItemLabels.parse((body as { labels?: unknown }).labels ?? {})
        : {}
      : {};
  return { item, labels };
}

/** Gate failure lines from a promote error (path starts with gate). */
export function gateFailureMessages(cause: unknown): string[] {
  if (cause === null || typeof cause !== "object") return [];
  const fields = (cause as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return [];
  return fields
    .filter((field): field is ErrorBody.Field => {
      if (field === null || typeof field !== "object") return false;
      const candidate = field as { path?: unknown; message?: unknown };
      return (
        Array.isArray(candidate.path) &&
        candidate.path[0] === "gate" &&
        typeof candidate.message === "string"
      );
    })
    .map((field) => field.message);
}

export function isGateFailure(cause: unknown): boolean {
  return gateFailureMessages(cause).length > 0;
}
