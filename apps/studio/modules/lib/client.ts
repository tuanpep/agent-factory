import { Client } from "@xone/contracts/client";

import { isAuthEndpoint } from "../auth/lib";

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Called when an API request answers 401, so the workspace can return to sign-in. */
export function onUnauthorized(listener: UnauthorizedListener) {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

const fetchWithSession: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.status === 401) {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!isAuthEndpoint(url)) {
      unauthorizedListeners.forEach((listener) => listener());
    }
  }
  return response;
};

/** Same origin: Next.js forwards /api/* to the agent server, so the browser never holds a key. */
export const client = Client.create({ fetch: fetchWithSession });
