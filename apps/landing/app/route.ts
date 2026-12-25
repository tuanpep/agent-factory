import type { NextRequest } from "next/server";

import { requestLocale } from "@/lib/locale";

/** Sends `/` to the reader's language. */
export function GET(request: NextRequest) {
  // Relative on purpose: behind a reverse proxy the request URL holds the container's own address.
  // Not in `proxy.ts`, because Next accepts only absolute redirects there.
  return new Response(null, {
    status: 307,
    headers: {
      Location: `/${requestLocale(request)}`,
      Vary: "Accept-Language, Cookie",
      "Cache-Control": "private, no-store",
    },
  });
}
