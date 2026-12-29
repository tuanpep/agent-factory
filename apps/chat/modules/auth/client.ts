"use client";

import { Client } from "@xone/contracts/client";

import { withWorkspaceQuery } from "@/lib/workspace-scope";

import { authMethods } from "./api";
import { loginPath, responseErrorCode, shouldRedirectToLogin } from "./lib";

let redirecting = false;
const reauthListeners = new Set<() => void>();

/** Called when a request answers `reauth_required`, so the workspace can ask to confirm identity. */
export function onReauthRequired(listener: () => void) {
  reauthListeners.add(listener);
  return () => {
    reauthListeners.delete(listener);
  };
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const sessionFetch: typeof fetch = async (input, init) => {
  const response = await fetch(withWorkspaceQuery(input), init);
  if (typeof window === "undefined") return response;
  if (
    response.status === 401 &&
    (await responseErrorCode(response)) === "reauth_required"
  ) {
    reauthListeners.forEach((listener) => listener());
    return response;
  }
  if (
    !redirecting &&
    shouldRedirectToLogin({
      status: response.status,
      url: requestUrl(input),
      pathname: window.location.pathname,
    })
  ) {
    redirecting = true;
    window.location.replace(
      loginPath(`${window.location.pathname}${window.location.search}`),
    );
  }
  return response;
};

const base = Client.create({ fetch: sessionFetch });

/** Same origin: Next.js forwards /api/* to the agent server, so the browser never holds a key. */
export const client = {
  ...base,
  auth: { ...base.auth, ...authMethods(sessionFetch) },
};
