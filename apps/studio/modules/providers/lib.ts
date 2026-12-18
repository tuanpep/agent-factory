import { Provider } from "@xone/contracts/provider";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type ProviderForm = {
  name: string;
  models: string[];
  baseUrl: string;
  apiKey: string;
};

/** Validates a new provider with the contracts schema; blank base URLs are omitted. */
export function createProviderInput(
  form: ProviderForm,
): { input: Provider.CreateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const parsed = Provider.CreateInput.safeParse({
    name: form.name.trim(),
    models: form.models,
    ...(baseUrl ? { baseUrl } : {}),
    apiKey: form.apiKey,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** Validates an update; a blank API key is omitted so the stored key is kept. */
export function updateProviderInput(
  form: ProviderForm,
): { input: Provider.UpdateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const apiKey = form.apiKey.trim() ? form.apiKey : undefined;
  const parsed = Provider.UpdateInput.safeParse({
    name: form.name.trim(),
    models: form.models,
    ...(baseUrl ? { baseUrl } : {}),
    ...(apiKey === undefined ? {} : { apiKey }),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
