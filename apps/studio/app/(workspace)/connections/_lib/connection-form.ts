import { Connection } from "@xone/contracts/connection";
import { Id } from "@xone/contracts/id";
import { Secret } from "@xone/contracts/secret";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { z } from "zod";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type ConnectionCreateForm = {
  toolboxID: string;
  authSchemeID: string;
  scope: Connection.Scope;
  secret: string;
  clientID: string;
  clientSecret: string;
};

export type ConnectionUpdateForm = {
  secret: string;
  clientID: string;
  clientSecret: string;
  disabled: boolean;
};

export const emptyCreateForm = (): ConnectionCreateForm => ({
  toolboxID: "",
  authSchemeID: "",
  scope: "personal",
  secret: "",
  clientID: "",
  clientSecret: "",
});

export function tokenFormat(scheme: Toolbox.AuthScheme | undefined) {
  if (scheme?.type === "bearer") return "raw";
  if (
    scheme?.type === "apiKey" &&
    scheme.in === "header" &&
    scheme.name.toLowerCase() === "authorization"
  )
    return "authorization";
}

export const newConnectionSecretName = () =>
  `CONNECTION_${Id.create("connection").slice(4).replaceAll("-", "_").toUpperCase()}`;

export function validateTokenSecret(
  value: string,
): { input: Secret.PutInput } | { issues: Issues } {
  const parsed = Secret.PutInput.safeParse({
    value,
    // Beyond any updatable revision: an existing name cannot be overwritten.
    revision: 2_147_483_647,
  });
  if (!parsed.success) {
    return { issues: { token: parsed.error.issues[0].message } };
  }
  return { input: parsed.data };
}

/** Validates the create form against the chosen scheme and the contract input schema. */
export function validateConnectionCreate(
  form: ConnectionCreateForm,
  options: { scheme?: Toolbox.AuthScheme; isAdmin: boolean },
): { input: Connection.CreateInput } | { issues: Issues } {
  const local: Issues = {};
  const toolboxID = form.toolboxID.trim();
  const authSchemeID = form.authSchemeID.trim();
  if (!toolboxID) local.toolboxID = "Choose a toolbox.";
  if (!authSchemeID) local.authSchemeID = "Choose an auth scheme.";
  if (form.scope === "shared" && !options.isAdmin)
    local.scope = "Only administrators can manage shared connections.";

  const scheme = options.scheme;
  if (!scheme) {
    if (toolboxID && authSchemeID)
      local.authSchemeID = "This auth scheme does not exist on the toolbox.";
    return { issues: local };
  }

  if (scheme.type === "oauth2") {
    if (form.scope === "personal" && scheme.flow === "clientCredentials")
      local.scope = "Client-credentials connections must be shared.";
    if (form.scope === "shared") {
      const clientID = form.clientID.trim();
      if (!clientID) local.clientID = "Enter the OAuth client ID.";
      if (!form.clientSecret)
        local.clientSecret = "Enter the OAuth client secret.";
      return finish(Connection.CreateInput, local, {
        toolboxID,
        authSchemeID,
        scope: form.scope,
        ...(clientID ? { clientID } : {}),
        ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
      });
    }
    return finish(Connection.CreateInput, local, {
      toolboxID,
      authSchemeID,
      scope: form.scope,
    });
  }

  const secret = form.secret.trim();
  if (!secret) local.secret = "Choose a stored secret.";
  return finish(Connection.CreateInput, local, {
    toolboxID,
    authSchemeID,
    scope: form.scope,
    ...(secret ? { secret } : {}),
  });
}

/** Validates the edit form against the connection metadata and the update input schema. */
export function validateConnectionUpdate(
  form: ConnectionUpdateForm,
  connection: Connection.Metadata,
): { input: Connection.UpdateInput } | { issues: Issues } {
  const local: Issues = {};
  const candidate: Record<string, unknown> = { disabled: form.disabled };
  if (connection.fingerprint.type === "oauth2") {
    if (connection.scope === "shared") {
      const clientID = form.clientID.trim();
      if (clientID) candidate.clientID = clientID;
      if (form.clientSecret) candidate.clientSecret = form.clientSecret;
    }
  } else {
    const secret = form.secret.trim();
    if (secret) candidate.secret = secret;
  }
  return finish(Connection.UpdateInput, local, candidate);
}

function finish<T>(
  schema: z.ZodType<T>,
  local: Issues,
  candidate: unknown,
): { input: T } | { issues: Issues } {
  const parsed = schema.safeParse(candidate);
  if (parsed.success && !Object.keys(local).length)
    return { input: parsed.data };
  return {
    issues: {
      ...(parsed.success ? {} : toIssues(parsed.error.issues)),
      ...local,
    },
  };
}
