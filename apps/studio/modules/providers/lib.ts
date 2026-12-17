import { Provider } from "@xone/contracts/provider";

import { toIssues, type Issues } from "../lib/issues";

export type ProviderForm = {
  name: string;
  model: string;
  baseUrl: string;
  apiKey: string;
};

export function createProviderInput(
  form: ProviderForm,
): { input: Provider.CreateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const parsed = Provider.CreateInput.safeParse({
    name: form.name.trim(),
    model: form.model.trim(),
    ...(baseUrl ? { baseUrl } : {}),
    apiKey: form.apiKey,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function updateProviderInput(
  form: ProviderForm,
): { input: Provider.UpdateInput } | { issues: Issues } {
  const baseUrl = form.baseUrl.trim();
  const apiKey = form.apiKey.trim() ? form.apiKey : undefined;
  const parsed = Provider.UpdateInput.safeParse({
    name: form.name.trim(),
    model: form.model.trim(),
    ...(baseUrl ? { baseUrl } : {}),
    ...(apiKey === undefined ? {} : { apiKey }),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
