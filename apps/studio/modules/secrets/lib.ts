import { Secret } from "@xone/contracts/secret";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type SecretForm = {
  name: string;
  value: string;
};

/** Validates a secret name, trimming surrounding whitespace. */
export function validateSecretName(
  value: string,
): { name: Secret.Name } | { issues: Issues } {
  const parsed = Secret.Name.safeParse(value.trim());
  if (parsed.success) return { name: parsed.data };
  return {
    issues: {
      name:
        parsed.error.issues[0]?.message ??
        "Use a secret name such as ORDERS_TOKEN",
    },
  };
}

/** Validates the upsert form against both secret contracts schemas. */
export function validateSecretPut(
  form: SecretForm,
): { name: Secret.Name; input: Secret.PutInput } | { issues: Issues } {
  const parsedName = Secret.Name.safeParse(form.name.trim());
  const parsedValue = Secret.PutInput.safeParse({ value: form.value });
  if (parsedName.success && parsedValue.success) {
    return { name: parsedName.data, input: parsedValue.data };
  }

  const issues: Issues = {};
  if (!parsedName.success) {
    issues.name =
      parsedName.error.issues[0]?.message ??
      "Use a secret name such as ORDERS_TOKEN";
  }
  if (!parsedValue.success) {
    issues.value =
      toIssues(parsedValue.error.issues).value ??
      parsedValue.error.issues[0]?.message ??
      "Use a valid secret value";
  }
  return { issues };
}
