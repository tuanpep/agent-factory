import { Connection } from "@xone/contracts/connection";
import { ErrorBody } from "@xone/contracts/error";
import { z } from "zod";

export class ConnectionApiError extends Error {
  override name = "ConnectionApiError";
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(path, init);
  if (response.ok) return response;
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new ConnectionApiError(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
  );
}

/** Starts the server-owned OAuth attempt and returns the provider URL to navigate to. */
export async function startOAuth(
  request: Pick<Connection.Request, "toolboxID" | "authSchemeID">,
): Promise<string> {
  const response = await api(
    "/api/connections/oauth/start",
    sendJson("POST", {
      toolboxID: request.toolboxID,
      authSchemeID: request.authSchemeID,
      scope: "personal",
    }),
  );
  const parsed = Connection.OAuthStart.safeParse(await response.json());
  if (!parsed.success)
    throw new Error("The server did not return an authorization URL.");
  return parsed.data.authorizationUrl;
}

/** True when the auth scheme is not an authorization-code OAuth scheme, so the card asks for a credential. */
export function isOAuthUnsupported(cause: unknown): boolean {
  return (
    cause instanceof ConnectionApiError &&
    cause.status === 400 &&
    cause.message.includes("authorization-code auth scheme")
  );
}

/** A per-user secret name scoped to one toolbox auth scheme. */
export function connectionSecretName(
  request: Pick<Connection.Request, "toolboxID" | "authSchemeID">,
) {
  const clean = (value: string) =>
    value
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toUpperCase();
  return `XONE_CONN_${clean(request.toolboxID)}_${clean(request.authSchemeID)}`;
}

/**
 * Stores the credential as a per-user secret and creates or updates the personal connection that uses it.
 * Returns the connection metadata; it never reads a secret value back.
 */
export async function saveConnectionSecret(
  request: Pick<Connection.Request, "toolboxID" | "authSchemeID">,
  value: string,
): Promise<Connection.Metadata> {
  const name = connectionSecretName(request);
  await api(
    `/api/secrets/${encodeURIComponent(name)}`,
    sendJson("PUT", { value }),
  );
  const listed = await api("/api/connections");
  const connections = z.array(Connection.Metadata).parse(await listed.json());
  const existing = connections.find(
    (connection) =>
      connection.scope === "personal" &&
      connection.toolboxID === request.toolboxID &&
      connection.authSchemeID === request.authSchemeID,
  );
  if (existing) {
    const updated = await api(
      `/api/connections/${encodeURIComponent(existing.id)}`,
      sendJson("PATCH", { secret: name }),
    );
    return Connection.Metadata.parse(await updated.json());
  }
  const created = await api(
    "/api/connections",
    sendJson("POST", {
      toolboxID: request.toolboxID,
      authSchemeID: request.authSchemeID,
      scope: "personal",
      secret: name,
    }),
  );
  return Connection.Metadata.parse(await created.json());
}
