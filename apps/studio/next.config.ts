import path from "node:path";

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { xoneServerUrl } from "./app/env";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  /** An MCP client's sign-in request is in the query string, so the request log leaves those addresses out. */
  logging: { incomingRequests: { ignore: [/oauth(\/|%2F)authorize/i] } },
  /** The Docker image runs a self-contained server; local `next start` keeps the default output. */
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  /** Trace from the monorepo root so workspace packages and hoisted modules land in the standalone build. */
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  /** Workspace packages ship TypeScript source. */
  transpilePackages: ["@xone/contracts", "@xone/ui"],
  /** Old administration addresses keep working. `/audit/runs` stays in Studio. */
  async redirects() {
    return [
      { source: "/users", destination: "/admin/users", permanent: true },
      {
        source: "/users/:path*",
        destination: "/admin/users/:path*",
        permanent: true,
      },
      { source: "/members", destination: "/admin/members", permanent: true },
      { source: "/teams", destination: "/admin/teams", permanent: true },
      {
        source: "/providers",
        destination: "/admin/providers",
        permanent: true,
      },
      {
        source: "/providers/:path*",
        destination: "/admin/providers/:path*",
        permanent: true,
      },
      { source: "/ceiling", destination: "/admin/ceiling", permanent: true },
      {
        source: "/ceiling/:path*",
        destination: "/admin/ceiling/:path*",
        permanent: true,
      },
      { source: "/settings", destination: "/admin/settings", permanent: true },
      {
        source: "/workspace-secrets",
        destination: "/admin/workspace-secrets",
        permanent: true,
      },
      { source: "/audit", destination: "/admin/audit", permanent: true },
      {
        source: "/audit/auth",
        destination: "/admin/audit/auth",
        permanent: true,
      },
      {
        source: "/audit/config",
        destination: "/admin/audit/config",
        permanent: true,
      },
      { source: "/reviews", destination: "/admin/approvals", permanent: true },
    ];
  },
  /** The whole agent API, under this site's own origin: no CORS, no key in the browser. */
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${xoneServerUrl}/api/:path*` },
      /** How an MCP client finds the sign-in server. Exactly these paths; proxy.ts checks their `Host`. */
      ...[
        "/.well-known/oauth-protected-resource/api/mcp",
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-authorization-server",
      ].map((source) => ({
        source,
        destination: `${xoneServerUrl}${source}`,
      })),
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
    /**
     * Without this a rewrite also forwards `/API/...`, which the matcher in proxy.ts does not match, so a prefetch
     * header would skip the `Host` check.
     */
    caseSensitiveRoutes: true,
    /**
     * proxy.ts buffers each /api body and silently cuts it at 10MB by default. This fits a plugin upload
     * (`AgentPlugin.MAX_UPLOAD_BODY_BYTES`); the server enforces the real per-route limits. Next buffers up to this
     * before proxy.ts can answer, so refusing by size there would not save the memory.
     */
    proxyClientMaxBodySize: "36mb",
    optimizePackageImports: [
      "@mantine/core",
      "@mantine/hooks",
      "@tabler/icons-react",
    ],
  },
};

export default withNextIntl(nextConfig);
