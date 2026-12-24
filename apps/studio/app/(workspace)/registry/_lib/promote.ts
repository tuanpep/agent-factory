import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import { Registry } from "@xone/contracts/registry";
import { z } from "zod";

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
