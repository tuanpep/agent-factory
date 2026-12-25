import { Marketplace } from "@xone/contracts/marketplace";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type CustomKind = "api" | "mcp";
export type CustomAuthType = "none" | "bearer" | "apiKey";

export type CustomForm = {
  kind: CustomKind;
  name: string;
  prefix: string;
  description: string;
  baseUrl: string;
  operationName: string;
  operationDescription: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  auth: CustomAuthType;
  apiKeyName: string;
  apiKeyIn: "header" | "query";
  url: string;
};

export function emptyCustomForm(): CustomForm {
  return {
    kind: "api",
    name: "",
    prefix: "",
    description: "",
    baseUrl: "",
    operationName: "",
    operationDescription: "",
    method: "GET",
    path: "/",
    auth: "none",
    apiKeyName: "",
    apiKeyIn: "header",
    url: "",
  };
}

export function prefixFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

export function validateCustomForm(
  form: CustomForm,
): { input: Marketplace.CustomInput } | { issues: Issues } {
  const input =
    form.kind === "mcp"
      ? {
          kind: "mcp" as const,
          name: form.name,
          prefix: form.prefix,
          description: form.description,
          url: form.url,
        }
      : {
          kind: "api" as const,
          name: form.name,
          prefix: form.prefix,
          description: form.description,
          baseUrl: form.baseUrl,
          operationName: form.operationName,
          operationDescription: form.operationDescription,
          method: form.method,
          path: form.path,
          auth:
            form.auth === "apiKey"
              ? {
                  type: "apiKey" as const,
                  in: form.apiKeyIn,
                  name: form.apiKeyName,
                }
              : { type: form.auth },
        };
  const parsed = Marketplace.CustomInput.safeParse(input);
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
