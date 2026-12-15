import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod/v4";

/** Read from the repo root `.env` (see the scripts in package.json), shared with the agent server. */
export const env = createEnv({
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]),
    /** The agent server's port, as the server reads it. */
    XONE_PORT: z.coerce.number().int().positive().default(3001),
    /** The agent API. Only the Next.js server talks to it; the browser calls /api/*. Defaults to XONE_PORT. */
    XONE_SERVER_URL: z.url().optional(),
  },
  client: {},
  experimental__runtimeEnv: {},
  emptyStringAsUndefined: true,
});

export const xoneServerUrl =
  env.XONE_SERVER_URL ?? `http://localhost:${env.XONE_PORT}`;
