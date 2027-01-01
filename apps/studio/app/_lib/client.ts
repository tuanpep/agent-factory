"use client";

import { Client } from "@xone/contracts/client";

import { authMethods } from "./auth-api";
import { isAuthEndpoint, responseErrorCode } from "./auth";
import { withWorkspaceQuery } from "./workspace-scope";

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
const reauthListeners = new Set<() => void>();

/** Called when an API request answers 401, so the workspace can return to sign-in. */
export function onUnauthorized(listener: UnauthorizedListener) {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

/** Called when a request answers `reauth_required`, so the workspace can ask to confirm identity. */
export function onReauthRequired(listener: () => void) {
  reauthListeners.add(listener);
  return () => {
    reauthListeners.delete(listener);
  };
}

const sessionFetch: typeof fetch = async (input, init) => {
  const response = await fetch(withWorkspaceQuery(input), init);
  if (response.status === 401) {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if ((await responseErrorCode(response)) === "reauth_required") {
      reauthListeners.forEach((listener) => listener());
      return response;
    }
    if (!isAuthEndpoint(url)) {
      unauthorizedListeners.forEach((listener) => listener());
    }
  }
  return response;
};

const base = Client.create({ fetch: sessionFetch });

/** For reads a page can do without: a refusal stays quiet instead of asking the reader to sign in again. */
export const optionalClient = Client.create({
  fetch: (input, init) => fetch(input, init),
});

/** Same origin: Next.js forwards /api/* to the agent server, so the browser never holds a key. */
export const client = {
  ...base,
  auth: { ...base.auth, ...authMethods(sessionFetch) },
};
