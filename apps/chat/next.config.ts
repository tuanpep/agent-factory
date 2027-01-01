import path from "node:path";

import bundleAnalyzer from "@next/bundle-analyzer";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { xoneServerUrl } from "./app/env";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  /** The Docker image runs a self-contained server; local `next start` keeps the default output. */
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  /** Trace from the monorepo root so workspace packages and hoisted modules land in the standalone build. */
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  /** Workspace packages ship TypeScript source. */
  transpilePackages: ["@xone/contracts", "@xone/ui"],
  /** The page and the agent API look like one site: no CORS, no key in the browser. */
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${xoneServerUrl}/api/:path*` },
    ];
  },
  /** Bottom-left would cover the navbar's collapse button in dev. */
  devIndicators: { position: "bottom-right" },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          /** Browsers honor HSTS only over HTTPS and ignore it over HTTP. */
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  experimental: {
    /** Otherwise /API/... skips the /api checks in proxy.ts (its matcher is case-sensitive) and is still rewritten. */
    caseSensitiveRoutes: true,
    optimizePackageImports: [
      "@mantine/core",
      "@mantine/hooks",
      "@tabler/icons-react",
    ],
  },
};

export default withBundleAnalyzer(withNextIntl(nextConfig));
