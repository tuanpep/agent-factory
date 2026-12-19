import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";

export const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
export const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
export const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
export const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
export const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000007";
export const TEST_ID = "tbt_01900000-0000-7000-8000-000000000008";
export const STAMP = "2026-01-01T00:00:00.000Z";

export const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

export const alice = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

export const DRAFT_HASH = "a".repeat(64);
export const PUBLISHED_HASH = "b".repeat(64);

export function spec(
  name = "orders",
  description = "Read orders.",
): Toolbox.Spec {
  return {
    name,
    description,
    category: "sales",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://orders.example/api",
        credentials: [],
        allowHosts: ["orders.example"],
        limits: {
          timeoutMs: 10_000,
          maxRequestBytes: 64 * 1024,
          maxResponseBytes: 20_000,
          maxRedirects: 5,
          retries: 0,
          rateLimitPerMinute: 60,
        },
        operations: [
          {
            name: "get_order",
            description: "Look up one order.",
            method: "GET",
            path: "/orders/{id}",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" } },
            },
            fixed: { query: {} },
            response: {},
            risk: "read",
          },
        ],
      },
    ],
  };
}

export function detail(
  overrides: Partial<Toolbox.Detail> = {},
): Toolbox.Detail {
  return {
    id: TOOLBOX_ID,
    spec: spec(),
    draftVersion: 3,
    draftHash: DRAFT_HASH,
    publishedVersion: 2,
    publishedHash: PUBLISHED_HASH,
    publishedAt: STAMP,
    lastTest: null,
    ownerID: ALICE_ID,
    ownerName: "Alice",
    reviewState: null,
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  };
}

export function versionSummary(
  version: number,
  status: Toolbox.VersionStatus,
  overrides: Partial<Toolbox.VersionSummary> = {},
): Toolbox.VersionSummary {
  const hash =
    version === 1
      ? "1".repeat(64)
      : version === 2
        ? PUBLISHED_HASH
        : DRAFT_HASH;
  return {
    id: TOOLBOX_ID,
    version,
    status,
    hash,
    note: null,
    revertedFrom: null,
    createdAt: STAMP,
    publishedAt: status === "published" ? STAMP : null,
    ...overrides,
  };
}

export function versionDetail(
  version: number,
  status: Toolbox.VersionStatus = "published",
  overrides: Partial<Toolbox.VersionDetail> = {},
): Toolbox.VersionDetail {
  const summary = versionSummary(version, status);
  return {
    ...summary,
    spec: spec(),
    tools: [],
    tests: [],
    references: [],
    ...overrides,
  };
}

export function reviewRecord(
  overrides: Partial<ToolboxReview.Record> = {},
): ToolboxReview.Record {
  return {
    id: REVIEW_ID,
    toolboxID: TOOLBOX_ID,
    version: 3,
    hash: DRAFT_HASH,
    submitterID: ALICE_ID,
    submitterName: "Alice",
    state: "pending",
    note: null,
    decisionNote: null,
    reviewerID: null,
    reviewerName: null,
    publishedVersion: null,
    createdAt: STAMP,
    decidedAt: null,
    ...overrides,
  };
}
