import { Provider } from "@xone/contracts/provider";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type ProviderForm = {
  name: string;
  /** Wire protocol; omitted leaves the provider default (OpenAI-compatible, or the stored kind on update). */
  kind?: Provider.Kind;
  models: string[];
  baseUrl: string;
  apiKey: string;
  /** Optional JSON object of per-model prices. */
  pricing?: string;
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

/** Validates a new provider with the contracts schema; blank base URLs and prices are omitted. */
export function createProviderInput(
  form: ProviderForm,
): { input: Provider.CreateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const pricing = parsePricing(form.pricing);
  if ("issues" in pricing) return pricing;
  const parsed = Provider.CreateInput.safeParse({
    name: form.name.trim(),
    ...(form.kind === undefined ? {} : { kind: form.kind }),
    models: form.models,
    ...(baseUrl ? { baseUrl } : {}),
    ...(pricing.value === undefined ? {} : { pricing: pricing.value }),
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
  const parsed = Provider.UpdateInput.safeParse({
    name: form.name.trim(),
    ...(form.kind === undefined ? {} : { kind: form.kind }),
    models: form.models,
    ...(baseUrl ? { baseUrl } : {}),
    ...(pricing.value === undefined ? {} : { pricing: pricing.value }),
    ...(apiKey === undefined ? {} : { apiKey }),
    revision,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
