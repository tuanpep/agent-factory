import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod/v4";

/** Only web addresses: `z.url()` alone would let `javascript:` into a link. */
const webUrl = z.url({ protocol: /^https?$/ });

/** Read at run time from the repo root `.env` or the container. */
export const env = createEnv({
  server: {
    XONE_CHAT_URL: webUrl.default("http://localhost:3000"),
    XONE_STUDIO_URL: webUrl.default("http://localhost:3002"),
    /** This page's public address. Unset keeps the page out of search engines, which suits local and test installs. */
    XONE_LANDING_URL: webUrl.optional(),
  },
  client: {},
  experimental__runtimeEnv: {},
  emptyStringAsUndefined: true,
});
