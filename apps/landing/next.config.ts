import path from "node:path";

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  /** The Docker image runs a self-contained server; local `next start` keeps the default output. */
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  /** Trace from the monorepo root so workspace packages and hoisted modules land in the standalone build. */
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  /** Workspace packages ship TypeScript source. */
  transpilePackages: ["@xone/ui"],
  /** The Content-Security-Policy needs a nonce per request, so `proxy.ts` sets it. */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          /** Browsers honor HSTS only over HTTPS and ignore it over HTTP. */
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
