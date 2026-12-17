"use client";

import { Client } from "@xone/contracts/client";

import { loginPath, shouldRedirectToLogin } from "./lib";

let redirecting = false;

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const fetchWithSession: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (typeof window === "undefined") return response;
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

/** Same origin: Next.js forwards /api/* to the agent server, so the browser never holds a key. */
export const client = Client.create({ fetch: fetchWithSession });
