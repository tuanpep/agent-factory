import { Secret } from "@xone/contracts/secret";

import type { Issues } from "../lib/issues";

export function validateSecret(form: {
  name: string;
  value: string;
}): { name: Secret.Name; input: Secret.PutInput } | { issues: Issues } {
  const name = Secret.Name.safeParse(form.name.trim());
  const value = Secret.PutInput.safeParse({ value: form.value });
  const issues: Issues = {};
  if (!name.success) {
    issues.name = name.error.issues[0]?.message ?? "Invalid secret name";
  }
  if (!value.success) {
    issues.value = value.error.issues[0]?.message ?? "Enter a value";
  }
  if (!name.success || !value.success) return { issues };
  return { name: name.data, input: value.data };
}
