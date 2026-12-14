# syntax=docker/dockerfile:1
#
# One Dockerfile, two images. Build them through docker-compose.yml, or alone:
#   docker build --target server -t xone-server .
#   docker build --target web -t xone-web --build-arg XONE_SERVER_URL=http://server:3001 .
#
# Workspace packages ship TypeScript source, so the server image runs `bun src/main.ts` with no build step.
# The web image is a Next.js standalone build run by Node.

ARG BUN_VERSION=1.4.5
ARG NODE_VERSION=24

# ---------------------------------------------------------------------------------------------------------------
# manifests: only package.json files and the lockfile. The install layers below depend on this stage's output,
# so editing source code does not reinstall dependencies. Finding the manifests (instead of listing them) keeps
# this file unchanged when a workspace package is added or renamed.
FROM oven/bun:${BUN_VERSION}-slim AS manifests
WORKDIR /src
COPY . .
RUN mkdir /manifests \
  && find . -name node_modules -prune -o \( -name package.json -o -name bun.lock -o -name bunfig.toml \) -print \
  | xargs cp --parents -t /manifests

# ---------------------------------------------------------------------------------------------------------------
# server-deps: production dependencies of @xone/server and the workspace packages it imports.
FROM oven/bun:${BUN_VERSION}-slim AS server-deps
WORKDIR /app
COPY --from=manifests /manifests ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --production --filter @xone/server

# ---------------------------------------------------------------------------------------------------------------
# server: the Bun HTTP + SSE agent server on :3001.
FROM oven/bun:${BUN_VERSION}-slim AS server
WORKDIR /app
ENV NODE_ENV=production \
  XONE_PORT=3001 \
  XONE_HOST=0.0.0.0
COPY --from=server-deps /app ./
COPY . .
# Source stays root-owned and read-only. The agent writes only to the run database (.xone) and the workspace.
RUN mkdir -p .xone workspace && chown -R bun:bun .xone workspace
USER bun
EXPOSE 3001
VOLUME ["/app/.xone"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.XONE_PORT ?? 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "apps/server/src/main.ts"]

# ---------------------------------------------------------------------------------------------------------------
# web-build: Next.js needs Node to build; Bun installs the workspace.
FROM node:${NODE_VERSION}-slim AS web-build
COPY --from=manifests /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=manifests /manifests ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --filter @xone/web
COPY . .
# The /api/* rewrite to the agent server is fixed at build time, so its URL is a build argument.
ARG XONE_SERVER_URL=http://server:3001
ENV NEXT_OUTPUT=standalone \
  NEXT_TELEMETRY_DISABLED=1 \
  XONE_SERVER_URL=${XONE_SERVER_URL}
RUN cd apps/web && node_modules/.bin/next build

# ---------------------------------------------------------------------------------------------------------------
# web: the standalone Next.js server on :3000.
FROM node:${NODE_VERSION}-slim AS web
WORKDIR /app
ENV NODE_ENV=production \
  NEXT_TELEMETRY_DISABLED=1 \
  HOSTNAME=0.0.0.0 \
  PORT=3000
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]
