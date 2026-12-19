import { invalidate } from "./use-request";

type KeyPart = string | number;

/**
 * Cache keys are dot/colon separated segments. Prefixes in the invalidation
 * map match whole segments through `matchesKeyPrefix`, so every key starts
 * with its resource root.
 */
const namespaced = (
  resource: string,
  action: string,
  ...segments: readonly KeyPart[]
): string => [`${resource}.${action}`, ...segments].join(":");

/** One typed key factory per cached resource. */
export const Keys = {
  agent: {
    prefix: "agent",
    specs: namespaced("agent", "specs"),
    detail: (id: string) => namespaced("agent", "detail", id),
  },
  toolbox: {
    prefix: "toolbox",
    list: namespaced("toolbox", "list"),
    detail: (id: string) => ["toolbox", id].join(":"),
    versions: (id: string) => ["toolbox", id, "versions"].join(":"),
    reviews: (id: string) => ["toolbox", id, "reviews"].join(":"),
    version: (id: string, version: number | "none") =>
      ["toolbox", id, "version", version].join(":"),
  },
  registry: {
    prefix: "registry",
    list: (query = "") => namespaced("registry", "list", query),
    categories: namespaced("registry", "categories"),
    item: (id: string) => namespaced("registry", "item", id),
    usage: (id: string) => namespaced("registry", "usage", id),
    reviewsPrefix: namespaced("registry", "reviews"),
    reviews: (id: string) => namespaced("registry", "reviews", id),
  },
  catalog: {
    prefix: "catalog",
    tools: (query = "") => namespaced("catalog", "tools", query),
    categories: namespaced("catalog", "categories"),
  },
  review: {
    prefix: "review",
    queue: (filter: string) => namespaced("review", "queue", filter),
    pending: namespaced("review", "queue", "pending"),
  },
  provider: {
    prefix: "provider",
    list: namespaced("provider", "list"),
  },
  user: {
    prefix: "user",
    list: namespaced("user", "list"),
  },
  secret: {
    prefix: "secret",
    list: namespaced("secret", "list"),
  },
  settings: {
    prefix: "settings",
    info: namespaced("settings", "info"),
    ceiling: namespaced("settings", "ceiling"),
  },
} as const;

/**
 * Domain event → key prefixes to invalidate. Publishing or rolling back a
 * toolbox, or deciding a review, changes toolbox projections, the review
 * queue and the compiled catalog; registry saves can change catalog tools.
 */
export const invalidationMap = {
  "agent.saved": [Keys.agent.prefix],
  "agent.deleted": [Keys.agent.prefix],
  "toolbox.saved": [Keys.toolbox.prefix],
  "toolbox.deleted": [Keys.toolbox.prefix],
  "toolbox.published": [
    Keys.toolbox.prefix,
    Keys.review.prefix,
    Keys.catalog.prefix,
  ],
  "toolbox.rolledBack": [
    Keys.toolbox.prefix,
    Keys.review.prefix,
    Keys.catalog.prefix,
  ],
  "toolbox.reviewSubmitted": [Keys.toolbox.prefix, Keys.review.prefix],
  "toolbox.reviewDecided": [
    Keys.toolbox.prefix,
    Keys.review.prefix,
    Keys.catalog.prefix,
  ],
  "registry.saved": [Keys.registry.prefix, Keys.catalog.prefix],
  "registry.deleted": [Keys.registry.prefix, Keys.catalog.prefix],
  "registry.filesChanged": [Keys.registry.prefix],
  "registry.reviewAccepted": [Keys.registry.reviewsPrefix, Keys.catalog.prefix],
  "provider.saved": [Keys.provider.prefix],
  "provider.deleted": [Keys.provider.prefix],
  "user.saved": [Keys.user.prefix],
  "secret.saved": [Keys.secret.prefix],
  "secret.deleted": [Keys.secret.prefix],
  "settings.ceilingSaved": [Keys.settings.ceiling],
} as const satisfies Record<string, readonly string[]>;

export type CacheEvent = keyof typeof invalidationMap;

export function invalidationPrefixes(event: CacheEvent): readonly string[] {
  return invalidationMap[event];
}

/** Marks every cached key under each mapped prefix stale and refreshes subscribers. */
export function invalidateEvent(event: CacheEvent): void {
  invalidationPrefixes(event).forEach((prefix) => invalidate(prefix));
}
