import { Client } from "@xone/contracts/client";

/** Same origin: Next.js forwards /api/* to the agent server, so the browser never holds a key. */
export const client = Client.create();
