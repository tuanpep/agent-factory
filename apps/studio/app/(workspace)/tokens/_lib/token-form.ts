import { Auth } from "@xone/contracts/auth";

import { toIssues, type Issues } from "@/app/_lib/issues";

export const TOKEN_SCOPES = Auth.Scope.options;

export type TokenForm = {
  name: string;
  scopes: string[];
  expiresInDays: string;
};

export const DEFAULT_TOKEN_FORM: TokenForm = {
  name: "",
  scopes: ["read"],
  expiresInDays: "",
};

/** Validates the create-token draft with the contracts schema. */
export function validateCreateToken(
  form: TokenForm,
): { input: Auth.CreateTokenInput } | { issues: Issues } {
  const expiry = form.expiresInDays.trim();
  const parsed = Auth.CreateTokenInput.safeParse({
    name: form.name.trim(),
    scopes: form.scopes,
    ...(expiry === "" ? {} : { expiresInDays: Number(expiry) }),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
