import { Provider } from "@xone/contracts/provider";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type ProviderForm = {
  name: string;
  /** Wire protocol; omitted leaves the provider default (OpenAI-compatible, or the stored kind on update). */
  kind?: Provider.Kind;
  /** OpenAI wire API; omitted keeps the stored choice. */
  api?: Provider.Api;
  models: string[];
  baseUrl: string;
  apiKey: string;
  /** Optional JSON object of per-model prices. */
  pricing?: string;
  /** Optional JSON object of per-model capability records; blank records none. */
  capabilities?: string;
};

function parsePricing(
  raw: string | undefined,
): { value?: Provider.Input["pricing"] } | { issues: Issues } {
  const text = raw?.trim();
  if (!text) return {};
  try {
    return { value: JSON.parse(text) as Provider.Input["pricing"] };
  } catch {
    return { issues: { pricing: "Enter valid JSON." } };
  }
}

function parseCapabilities(
  raw: string | undefined,
): { value?: Provider.Input["capabilities"] } | { issues: Issues } {
  if (raw === undefined) return {};
  const text = raw.trim();
  if (!text) return { value: {} };
  try {
    return { value: JSON.parse(text) as Provider.Input["capabilities"] };
  } catch {
    return { issues: { capabilities: "Enter valid JSON." } };
  }
}

/** Validates a new provider with the contracts schema; blank base URLs and prices are omitted. */
export function createProviderInput(
  form: ProviderForm,
): { input: Provider.CreateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const pricing = parsePricing(form.pricing);
  if ("issues" in pricing) return pricing;
  const capabilities = parseCapabilities(
    form.capabilities?.trim() || undefined,
  );
  if ("issues" in capabilities) return capabilities;
  const parsed = Provider.CreateInput.safeParse({
    name: form.name.trim(),
    ...(form.kind === undefined ? {} : { kind: form.kind }),
    ...(form.api === undefined ? {} : { api: form.api }),
    models: form.models,
    ...(baseUrl ? { baseUrl } : {}),
    ...(pricing.value === undefined ? {} : { pricing: pricing.value }),
    ...(capabilities.value === undefined
      ? {}
      : { capabilities: capabilities.value }),
    apiKey: form.apiKey,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** Validates an update; a blank API key is omitted so the stored key is kept. */
export function updateProviderInput(
  form: ProviderForm,
  revision: number,
): { input: Provider.UpdateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const apiKey = form.apiKey.trim() ? form.apiKey : undefined;
  const pricing = parsePricing(form.pricing);
  if ("issues" in pricing) return pricing;
  const capabilities = parseCapabilities(form.capabilities);
  if ("issues" in capabilities) return capabilities;
  const parsed = Provider.UpdateInput.safeParse({
    name: form.name.trim(),
    ...(form.kind === undefined ? {} : { kind: form.kind }),
    ...(form.api === undefined ? {} : { api: form.api }),
    models: form.models,
    ...(baseUrl ? { baseUrl } : {}),
    ...(pricing.value === undefined ? {} : { pricing: pricing.value }),
    ...(capabilities.value === undefined
      ? {}
      : { capabilities: capabilities.value }),
    ...(apiKey === undefined ? {} : { apiKey }),
    revision,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
