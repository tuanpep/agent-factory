import { AgentSpec } from "@xone/contracts/agent-spec";
import { Client } from "@xone/contracts/client";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { inWorkspace, VIEWER_HINT } from "@/test/workspace";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache, useResource } from "@/app/_lib/use-request";
import { ToolboxEditor } from "../editor/toolbox-editor";
import { ToolboxRelease } from "./toolbox-release";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  validate: vi.fn(),
  importDocument: vi.fn(),
  secretList: vi.fn(),
  versions: vi.fn(),
  version: vi.fn(),
  reviews: vi.fn(),
  publish: vi.fn(),
  rollback: vi.fn(),
  submit: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  manifestExport: vi.fn(),
  specs: vi.fn(),
  diff: vi.fn(),
  deprecate: vi.fn(),
  undeprecate: vi.fn(),
  yank: vi.fn(),
}));

vi.mock("../../_lib/toolbox-api", () => ({
  diff: (...args: unknown[]) => mocks.diff(...args),
  deprecateVersion: (...args: unknown[]) => mocks.deprecate(...args),
  undeprecateVersion: (...args: unknown[]) => mocks.undeprecate(...args),
  yankVersion: (...args: unknown[]) => mocks.yank(...args),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: {
      specs: (...args: unknown[]) => mocks.specs(...args),
    },
    toolbox: {
      list: (...args: unknown[]) => mocks.list(...args),
      get: (...args: unknown[]) => mocks.get(...args),
      update: (...args: unknown[]) => mocks.update(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
      validate: (...args: unknown[]) => mocks.validate(...args),
      import: (...args: unknown[]) => mocks.importDocument(...args),
      versions: (...args: unknown[]) => mocks.versions(...args),
      version: (...args: unknown[]) => mocks.version(...args),
      reviews: (...args: unknown[]) => mocks.reviews(...args),
      publish: (...args: unknown[]) => mocks.publish(...args),
      rollback: (...args: unknown[]) => mocks.rollback(...args),
      submit: (...args: unknown[]) => mocks.submit(...args),
      approve: (...args: unknown[]) => mocks.approve(...args),
      reject: (...args: unknown[]) => mocks.reject(...args),
    },
    secret: {
      list: (...args: unknown[]) => mocks.secretList(...args),
    },
  },
}));

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  pathname: "/toolboxes/tbx_01900000-0000-7000-8000-000000000005",
  search: "tab=versions",
}));

vi.mock("../../_lib/manifest-api", () => ({
  manifestApi: {
    export: (...args: unknown[]) => mocks.manifestExport(...args),
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000007";
const TEST_ID = "tbt_01900000-0000-7000-8000-000000000008";
const STAMP = "2026-01-01T00:00:00.000Z";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const alice = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const DRAFT_HASH = "a".repeat(64);
const PUBLISHED_HASH = "b".repeat(64);

function spec(name = "orders", description = "Read orders."): Toolbox.Spec {
  return {
    name,
    description,
    category: "sales",
    prefix: "orders",
    enabled: true,
    composites: [],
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
            trust: "untrusted",
          },
        ],
      },
    ],
  };
}

function detail(overrides: Partial<Toolbox.Detail> = {}): Toolbox.Detail {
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

function versionSummary(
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
    semver: `1.${version - 1}.0`,
    build: version,
    status,
    hash,
    note: null,
    revertedFrom: null,
    deprecatedAt: null,
    yankedAt: null,
    createdAt: STAMP,
    publishedAt: status === "published" ? STAMP : null,
    ...overrides,
  };
}

function versionDetail(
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

function reviewRecord(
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

function renderEditor({
  user = admin,
  initial = detail(),
  probe = false,
}: {
  user?: typeof admin | typeof alice;
  initial?: Toolbox.Detail;
  probe?: boolean;
} = {}) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      {probe && <ProbeList />}
      {probe && <ProbeDetail id={initial.id} />}
      <ToolboxEditor detail={initial} />
    </AuthProvider>,
  );
}

function ProbeList() {
  useResource("toolbox.list", () => mocks.list());
  return null;
}

function ProbeDetail({ id }: { id: string }) {
  useResource(`toolbox:${id}`, () => mocks.get(id));
  return null;
}

function renderPanel({
  user = admin,
  initial = detail(),
  expected = {
    draftVersion: initial.draftVersion,
    publishedVersion: initial.publishedVersion,
  },
  dirty = false,
  busy = false,
}: {
  user?: typeof admin | typeof alice;
  initial?: Toolbox.Detail;
  expected?: { draftVersion: number; publishedVersion: number | null };
  dirty?: boolean;
  busy?: boolean;
} = {}) {
  return render(
    <ToolboxRelease
      detail={initial}
      user={user}
      expected={expected}
      dirty={dirty}
      busy={busy}
      onDetailChange={vi.fn()}
      onReviewChange={vi.fn()}
      onConflict={vi.fn()}
    />,
  );
}

const titleOf = (version: number) => `1.${version - 1}.0 · v${version}`;

/** Waits until the versions are listed. */
const listed = () =>
  screen.findByRole("button", { name: `Details of ${titleOf(1)}` });

async function choose(version: number | "Draft", action: string) {
  const name = version === "Draft" ? version : titleOf(version);
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: action, hidden: true }),
  );
}

/** The header is where a toolbox is published or sent for approval. */
async function open(action: string) {
  fireEvent.click(await screen.findByRole("button", { name: action }));
  return screen.findByRole("dialog");
}

async function actionsOf(version: number) {
  fireEvent.click(
    screen.getByRole("button", { name: `Actions for ${titleOf(version)}` }),
  );
  const menu = await screen.findByRole("menu");
  return within(menu)
    .getAllByRole("menuitem", { hidden: true })
    .map((entry) => entry.textContent);
}

beforeEach(() => {
  clearClientCache();
  nav.search = "tab=versions";
  nav.replace.mockReset();
  nav.push.mockReset();
  mocks.list.mockReset().mockResolvedValue([]);
  mocks.get.mockReset().mockResolvedValue(detail());
  mocks.update.mockReset().mockResolvedValue(detail());
  mocks.create.mockReset().mockResolvedValue(detail());
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.validate
    .mockReset()
    .mockResolvedValue({ ok: true, errors: [], tools: [] });
  mocks.importDocument.mockReset();
  mocks.secretList.mockReset().mockResolvedValue([]);
  mocks.versions
    .mockReset()
    .mockResolvedValue([
      versionSummary(1, "published"),
      versionSummary(2, "published"),
      versionSummary(3, "draft"),
    ]);
  mocks.version
    .mockReset()
    .mockImplementation(async (_id: string, version: number) =>
      versionDetail(version, version === 3 ? "draft" : "published"),
    );
  mocks.reviews.mockReset().mockResolvedValue([]);
  mocks.publish.mockReset();
  mocks.rollback.mockReset();
  mocks.submit.mockReset();
  mocks.approve.mockReset();
  mocks.reject.mockReset();
  mocks.manifestExport.mockReset();
  mocks.specs.mockReset().mockResolvedValue([]);
  mocks.diff.mockReset().mockResolvedValue({ bump: "patch", tools: [] });
  mocks.deprecate.mockReset();
  mocks.undeprecate.mockReset();
  mocks.yank.mockReset();
});

afterEach(() => {
  clearClientCache();
});

it("shows published status, versions and a version detail with changes, snapshots, tests and references", async () => {
  const v1 = versionDetail(1, "published", {
    spec: spec("orders", "Old orders."),
    tools: [
      {
        toolName: "orders_get_order",
        definition: {
          name: "orders_get_order",
          description: "Old order lookup.",
          parameters: { type: "object" },
          strict: true,
        },
        hash: "old-hash",
      },
    ],
  });
  const v2 = versionDetail(2, "published", {
    note: "Second release",
    spec: spec("orders", "Read orders now."),
    tools: [
      {
        toolName: "orders_get_order",
        definition: {
          name: "orders_get_order",
          description: "Look up one order.",
          parameters: { type: "object" },
          strict: true,
        },
        hash: "new-hash",
      },
    ],
    tests: [
      {
        id: TEST_ID,
        toolboxID: TOOLBOX_ID,
        version: 2,
        operation: "get_order",
        input: {},
        result: {
          passed: true,
          confirmationRequired: false,
          operation: "get_order",
          request: {
            method: "GET",
            url: "https://orders.example/api/orders/1",
            headers: {},
          },
        },
        passed: true,
        createdAt: STAMP,
      },
    ],
    references: [
      {
        agentID: "agt_01900000-0000-7000-8000-000000000011",
        agentName: "agent-one",
        version: 2,
        tools: ["orders_get_order"],
      },
    ],
  });
  mocks.version.mockImplementation(async (_id: string, version: number) =>
    version === 2 ? v2 : v1,
  );
  mocks.versions.mockResolvedValueOnce([
    versionSummary(1, "published"),
    versionSummary(2, "published", { note: "Second release" }),
    versionSummary(3, "draft"),
  ]);
  renderEditor({ user: admin, initial: detail({ ownerID: null }) });
  await listed();

  const [draftRow] = within(
    screen.getByRole("list", { name: "Versions" }),
  ).getAllByRole("listitem");
  expect(
    within(draftRow!).getByText("Published version v2"),
  ).toBeInTheDocument();
  expect(
    within(draftRow!).getByText("Differs from published"),
  ).toBeInTheDocument();
  // Hashes wait behind the details.
  expect(screen.queryByText(new RegExp(DRAFT_HASH))).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details of Draft" }));
  expect(screen.getByText(new RegExp(DRAFT_HASH))).toBeInTheDocument();
  expect(screen.getByText(new RegExp(PUBLISHED_HASH))).toBeInTheDocument();
  expect(screen.getByText("Note: Second release")).toBeInTheDocument();

  await choose(2, "View version 2");
  await waitFor(() =>
    expect(mocks.version).toHaveBeenCalledWith(TOOLBOX_ID, 2),
  );
  expect(mocks.version).toHaveBeenCalledWith(TOOLBOX_ID, 1);
  expect(await screen.findByText("Version 1.1.0 · v2")).toBeInTheDocument();
  expect(screen.getByText("Changes from v1")).toBeInTheDocument();
  expect(document.body).toHaveTextContent('"description": "Read orders now."');
  expect(screen.getByText("Tool definition snapshots")).toBeInTheDocument();
  expect(screen.getAllByText("orders_get_order").length).toBeGreaterThan(0);
  expect(screen.getByText("Test results for this content")).toBeInTheDocument();
  expect(screen.getByText(/get_order: Passed/)).toBeInTheDocument();
  expect(screen.getByText("Referenced agents")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "agent-one" })).toHaveAttribute(
    "href",
    "/agents/agt_01900000-0000-7000-8000-000000000011",
  );
});

it("confirms rollback with deduplicated impact and refreshes hashes and caches", async () => {
  const target = versionDetail(1, "published", {
    references: [
      {
        agentID: "agt_01900000-0000-7000-8000-000000000011",
        agentName: "agent-one",
        version: 2,
        tools: ["orders_get_order"],
      },
      {
        agentID: "agt_01900000-0000-7000-8000-000000000011",
        agentName: "agent-one",
        version: 2,
        tools: ["orders_list"],
      },
      {
        agentID: "agt_01900000-0000-7000-8000-000000000012",
        agentName: "agent-two",
        version: 1,
        tools: [],
      },
      {
        agentID: "agt_01900000-0000-7000-8000-000000000013",
        agentName: "agent-three",
        version: 3,
        tools: [],
      },
    ],
  });
  mocks.version.mockImplementation(async (_id: string, version: number) =>
    version === 1 ? target : versionDetail(version),
  );
  const rolledBack = detail({
    ownerID: null,
    publishedVersion: 4,
    publishedHash: "c".repeat(64),
  });
  mocks.rollback.mockResolvedValueOnce(rolledBack);
  renderEditor({
    user: admin,
    initial: detail({ ownerID: null }),
    probe: true,
  });
  await listed();

  await choose(1, "Roll back to version 1");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Roll back to v1?")).toBeInTheDocument();
  expect(within(dialog).getByText("Rollback impact")).toBeInTheDocument();
  const impactAgents = within(dialog).getAllByRole("link", {
    name: "agent-one",
  });
  expect(impactAgents).toHaveLength(1);
  expect(impactAgents[0]).toHaveAttribute(
    "href",
    "/agents/agt_01900000-0000-7000-8000-000000000011",
  );
  expect(dialog).toHaveTextContent(
    "Pinned to the current published v2 (keeps running it)",
  );
  expect(dialog).toHaveTextContent("orders_get_order, orders_list");
  expect(dialog).toHaveTextContent("Already on v1");
  expect(dialog).toHaveTextContent(
    "Rollback publishes v1 again as a new patch version.",
  );
  expect(dialog).toHaveTextContent("Pinned to another version");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mocks.rollback).not.toHaveBeenCalled();

  await choose(1, "Roll back to version 1");
  const confirmDialog = await screen.findByRole("dialog");
  fireEvent.click(
    within(confirmDialog).getByRole("button", { name: "Roll back" }),
  );
  await waitFor(() => expect(mocks.rollback).toHaveBeenCalledTimes(1));
  expect(mocks.rollback).toHaveBeenCalledWith(TOOLBOX_ID, {
    version: 1,
    expectedDraftVersion: 3,
    expectedPublishedVersion: 2,
  });
  // A toolbox rollback publishes a new version: nothing moves back to v1.
  expect(await screen.findByText("Published version v4")).toBeInTheDocument();
  expect(mocks.publish).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(mocks.versions.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.reviews.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.get.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.list.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
});

it("lets a contributor owner submit for review and disables repeat submissions", async () => {
  mocks.submit.mockResolvedValueOnce(reviewRecord({ note: "please review" }));
  renderEditor({
    user: alice,
    initial: detail({ ownerID: ALICE_ID, reviewState: null, review: null }),
  });
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  const dialog = await open("Submit for review");
  fireEvent.change(within(dialog).getByLabelText(/Note for reviewers/), {
    target: { value: "  please review  " },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Submit for review" }),
  );
  await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(1));
  expect(mocks.submit).toHaveBeenCalledWith(TOOLBOX_ID, {
    note: "please review",
    expectedDraftVersion: 3,
    expectedPublishedVersion: 2,
  });
  expect(
    await screen.findByText("A review is already pending."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Submit for review" }),
  ).toBeNull();
  expect(screen.getByText("Submitted by Alice")).toBeInTheDocument();
  expect(screen.getAllByText("Pending review").length).toBeGreaterThan(0);
  await waitFor(() =>
    expect(mocks.versions.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.reviews.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
});

it("lets an admin approve a pending contributor review and updates published state", async () => {
  const pending = reviewRecord({ note: "ready" });
  const approvedRecord = reviewRecord({
    state: "approved",
    reviewerID: ADMIN_ID,
    reviewerName: "Admin",
    decisionNote: "looks good",
    publishedVersion: 4,
    decidedAt: STAMP,
  });
  mocks.reviews.mockResolvedValueOnce([pending]);
  mocks.approve.mockResolvedValueOnce(
    detail({
      ownerID: ALICE_ID,
      publishedVersion: 4,
      publishedHash: "c".repeat(64),
      reviewState: "approved",
      review: approvedRecord,
    }),
  );
  renderEditor({
    user: admin,
    initial: detail({
      ownerID: ALICE_ID,
      reviewState: "pending",
      review: pending,
    }),
  });
  expect(await screen.findByText("Pending decision")).toBeInTheDocument();
  expect(
    screen.getByText(
      "This toolbox belongs to a contributor. Approve or reject the pending review to publish it.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  fireEvent.change(screen.getByLabelText(/Decision note/), {
    target: { value: "looks good" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(1));
  expect(mocks.approve).toHaveBeenCalledWith(TOOLBOX_ID, REVIEW_ID, {
    note: "looks good",
    expectedDraftVersion: 3,
    expectedPublishedVersion: 2,
  });
  expect(
    (await screen.findAllByText("Published version v4")).length,
  ).toBeGreaterThan(0);
  expect(screen.queryByText("Pending decision")).toBeNull();
  expect(screen.getByText("Reviewed by Admin")).toBeInTheDocument();
  expect(
    screen.getByText(
      "This toolbox belongs to a contributor. Ask the owner to submit the draft for review.",
    ),
  ).toBeInTheDocument();
});

it("lets an admin reject a pending review with a decision note", async () => {
  const pending = reviewRecord({ note: "ready" });
  const rejected = reviewRecord({
    state: "rejected",
    reviewerID: ADMIN_ID,
    reviewerName: "Admin",
    decisionNote: "needs work",
    decidedAt: STAMP,
  });
  mocks.reviews.mockResolvedValueOnce([pending]);
  mocks.reject.mockResolvedValueOnce(rejected);
  renderEditor({
    user: admin,
    initial: detail({
      ownerID: ALICE_ID,
      reviewState: "pending",
      review: pending,
    }),
  });
  await screen.findByText("Pending decision");
  fireEvent.change(screen.getByLabelText(/Decision note/), {
    target: { value: "needs work" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  await waitFor(() => expect(mocks.reject).toHaveBeenCalledTimes(1));
  expect(mocks.reject).toHaveBeenCalledWith(TOOLBOX_ID, REVIEW_ID, {
    note: "needs work",
    expectedDraftVersion: 3,
    expectedPublishedVersion: 2,
  });
  expect(
    await screen.findByText("Decision note: needs work"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Pending decision")).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.getAllByText("Rejected").length).toBeGreaterThan(0);
});

it("lets an admin publish a legacy toolbox with a note and refreshes hashes and caches", async () => {
  mocks.publish.mockResolvedValueOnce(
    detail({
      ownerID: null,
      publishedVersion: 4,
      publishedHash: "c".repeat(64),
    }),
  );
  renderEditor({
    user: admin,
    initial: detail({ ownerID: null }),
    probe: true,
  });
  // The Release tab has no publish form of its own.
  await listed();
  expect(screen.queryByLabelText(/Release note/)).toBeNull();
  const dialog = await open("Review and publish");
  fireEvent.change(within(dialog).getByLabelText(/Release note/), {
    target: { value: "  v4 release " },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
  await waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
  expect(mocks.publish).toHaveBeenCalledWith(TOOLBOX_ID, {
    note: "v4 release",
    expectedDraftVersion: 3,
    expectedPublishedVersion: 2,
  });
  expect(await screen.findByText("Published version v4")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() =>
    expect(mocks.get.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.list.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.versions.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  await waitFor(() =>
    expect(mocks.reviews.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
});

it("offers no publish or submit on the draft while it is dirty", async () => {
  const first = renderPanel({
    user: admin,
    initial: detail({ ownerID: null }),
    dirty: true,
  });
  await listed();
  expect(
    screen.queryByRole("button", { name: "Actions for Draft" }),
  ).toBeNull();
  await choose(1, "View version 1");
  first.unmount();
  clearClientCache();

  const second = renderPanel({
    user: alice,
    initial: detail({ ownerID: ALICE_ID }),
    dirty: true,
  });
  await listed();
  expect(
    screen.getByText("Save the draft before submitting for review."),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: `Actions for ${titleOf(1)}` }),
  );
  await screen.findByRole("menu");
  expect(
    screen.queryByRole("menuitem", {
      name: "Roll back to version 1",
      hidden: true,
    }),
  ).toBeNull();
  second.unmount();
});

it("shows read-only hints for contributors who do not own the toolbox and for admins on contributor toolboxes", async () => {
  const first = renderPanel({
    user: alice,
    initial: detail({ ownerID: BOB_ID }),
  });
  await listed();
  expect(
    screen.getByText(
      "Only the toolbox owner can submit this draft for review.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Submit for review" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(await actionsOf(1)).not.toContain("Roll back to version 1");
  first.unmount();
  clearClientCache();

  const second = renderPanel({
    user: admin,
    initial: detail({ ownerID: ALICE_ID }),
  });
  await listed();
  expect(
    screen.getByText(
      "This toolbox belongs to a contributor. Ask the owner to submit the draft for review.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(await actionsOf(1)).not.toContain("Roll back to version 1");
  second.unmount();
});

it("exports a manifest for a specific version and downloads the attachment", async () => {
  const blobs: Blob[] = [];
  const createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return "blob:manifest";
  });
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: revokeObjectURL,
  });
  let clicked: { href: string; download: string } | undefined;
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      clicked = { href: this.href, download: this.download };
    });
  mocks.manifestExport.mockResolvedValueOnce({
    blob: new Blob(['{"apiVersion":"xone.dev/toolbox/v1"}'], {
      type: "application/json",
    }),
    filename: "orders.json",
  });

  renderPanel({ user: alice, initial: detail({ ownerID: BOB_ID }) });
  await listed();
  await choose(2, "Export version 2");

  await waitFor(() =>
    expect(mocks.manifestExport).toHaveBeenCalledWith(
      TOOLBOX_ID,
      2,
      "orders.json",
    ),
  );
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  expect(blobs[0]).toBeInstanceOf(Blob);
  expect(clicked).toEqual({ href: "blob:manifest", download: "orders.json" });
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:manifest");
  click.mockRestore();
});

it("shows an export failure above the versions", async () => {
  mocks.manifestExport.mockRejectedValueOnce(
    new Error("No exported version with that number"),
  );
  renderPanel();
  await listed();
  await choose(1, "Export version 1");
  expect(
    await screen.findByText("No exported version with that number"),
  ).toBeInTheDocument();
});

it("shows a conflict on publish and reloads the latest detail after confirmation", async () => {
  const current = detail({
    ownerID: null,
    spec: spec("orders", "Server orders."),
    draftVersion: 4,
    draftHash: "e".repeat(64),
    publishedVersion: 3,
    publishedHash: "d".repeat(64),
  });
  mocks.publish.mockRejectedValueOnce(
    new Client.Error(
      409,
      "Conflict on publish",
      [{ path: ["expectedDraftVersion"], message: "Draft is at version 4" }],
      current,
    ),
  );
  renderEditor({
    user: admin,
    initial: detail({ ownerID: null }),
    probe: true,
  });
  const dialog = await open("Review and publish");
  fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
  expect(
    await screen.findByText("Latest server state: draft v4, published v3."),
  ).toBeInTheDocument();
  expect(
    screen.getAllByText("This toolbox changed on the server").length,
  ).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
  expect(await screen.findByText("Reload latest version?")).toBeInTheDocument();
  const confirmDialog = await screen.findByRole("dialog");
  fireEvent.click(
    within(confirmDialog).getByRole("button", { name: "Reload" }),
  );
  await waitFor(() =>
    expect(
      screen.queryAllByText("This toolbox changed on the server"),
    ).toHaveLength(0),
  );
  expect(screen.getAllByText("Published version v3").length).toBeGreaterThan(0);
  await waitFor(() =>
    expect(mocks.versions.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
});

it("closes rollback confirmation on a conflict and shows the reload notice", async () => {
  const current = detail({
    ownerID: null,
    draftVersion: 4,
    draftHash: "e".repeat(64),
    publishedVersion: 3,
    publishedHash: "d".repeat(64),
  });
  mocks.rollback.mockRejectedValueOnce(
    new Client.Error(
      409,
      "Conflict on rollback",
      [
        {
          path: ["expectedPublishedVersion"],
          message: "Published version is 3; expected 2",
        },
      ],
      current,
    ),
  );
  renderEditor({ user: admin, initial: detail({ ownerID: null }) });
  await listed();
  await choose(1, "Roll back to version 1");
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Roll back" }));
  expect(
    await screen.findByText("Latest server state: draft v4, published v3."),
  ).toBeInTheDocument();
  expect(
    screen.getAllByText("This toolbox changed on the server").length,
  ).toBeGreaterThan(0);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows semver with build, lifecycle badges and deprecate/yank actions", async () => {
  mocks.versions.mockResolvedValue([
    versionSummary(1, "published", { deprecatedAt: STAMP }),
    versionSummary(2, "published", { yankedAt: STAMP }),
    versionSummary(3, "draft"),
  ]);
  mocks.deprecate.mockResolvedValue(
    versionDetail(2, "published", { deprecatedAt: STAMP }),
  );
  mocks.undeprecate.mockResolvedValue(
    versionDetail(1, "published", { deprecatedAt: null }),
  );
  mocks.yank.mockResolvedValue(
    versionDetail(1, "published", {
      deprecatedAt: STAMP,
      yankedAt: STAMP,
    }),
  );
  renderPanel({ user: admin, initial: detail({ ownerID: null }) });
  await listed();

  expect(screen.getByText(titleOf(1))).toBeInTheDocument();
  expect(screen.getByText(titleOf(2))).toBeInTheDocument();
  expect(screen.getByText("Deprecated")).toBeInTheDocument();
  expect(screen.getByText("Yanked")).toBeInTheDocument();

  await choose(2, "Deprecate version 2");
  await waitFor(() =>
    expect(mocks.deprecate).toHaveBeenCalledWith(TOOLBOX_ID, 2),
  );

  await waitFor(() => expect(mocks.versions.mock.calls.length).toBe(2));
  await choose(1, "Undeprecate version 1");
  await waitFor(() =>
    expect(mocks.undeprecate).toHaveBeenCalledWith(TOOLBOX_ID, 1),
  );

  await choose(1, "Yank version 1");
  // Removing cannot be undone, so nothing is sent until it is confirmed.
  const confirm = await screen.findByRole("dialog");
  expect(mocks.yank).not.toHaveBeenCalled();
  fireEvent.click(
    within(confirm).getByRole("button", { name: "Yank version" }),
  );
  await waitFor(() => expect(mocks.yank).toHaveBeenCalledWith(TOOLBOX_ID, 1));
});

it("shows the computed bump and sends a raised bump on publish", async () => {
  mocks.versions.mockResolvedValue([
    versionSummary(1, "published"),
    versionSummary(2, "published"),
    versionSummary(3, "draft"),
  ]);
  mocks.diff.mockResolvedValue({
    bump: "minor",
    tools: [
      {
        toolName: "orders_get_order",
        change: "changed",
        reasons: ["Description changed"],
        bump: "minor",
      },
    ],
  });
  mocks.publish.mockResolvedValueOnce(
    detail({
      ownerID: null,
      publishedVersion: 4,
      publishedHash: "c".repeat(64),
    }),
  );
  renderEditor({ user: admin, initial: detail({ ownerID: null }) });
  await open("Review and publish");
  expect(
    await screen.findByText("Computed bump: Minor → 1.2.0"),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("combobox", { name: "Release bump" }));
  fireEvent.click(await screen.findByText("Major (2.0.0)"));
  fireEvent.change(screen.getByLabelText(/Release note/), {
    target: { value: "Raise" },
  });
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Publish",
    }),
  );

  await waitFor(() =>
    expect(mocks.publish).toHaveBeenCalledWith(TOOLBOX_ID, {
      note: "Raise",
      expectedDraftVersion: 3,
      expectedPublishedVersion: 2,
      bump: "major",
    }),
  );
});

it("shows the version diff with bump reasons when a version is selected", async () => {
  mocks.versions.mockResolvedValue([
    versionSummary(1, "draft"),
    versionSummary(2, "published"),
    versionSummary(3, "draft"),
    versionSummary(4, "published"),
  ]);
  mocks.version.mockImplementation(async (_id: string, version: number) =>
    versionDetail(version, version % 2 === 0 ? "published" : "draft"),
  );
  mocks.diff.mockImplementation(
    async (_id: string, from: number, to: number) =>
      from === 2 && to === 4
        ? {
            bump: "major",
            tools: [
              {
                toolName: "orders_get_order",
                change: "changed",
                reasons: ["Parameter 'id' type narrowed from string to number"],
                bump: "major",
              },
            ],
          }
        : { bump: "patch", tools: [] },
  );
  renderPanel({
    user: admin,
    initial: detail({
      ownerID: null,
      draftVersion: 3,
      publishedVersion: 4,
    }),
  });
  await listed();
  await choose(4, "View version 4");

  expect(await screen.findByText("Semver impact")).toBeInTheDocument();
  await waitFor(() =>
    expect(mocks.diff).toHaveBeenCalledWith(TOOLBOX_ID, 2, 4),
  );
  expect(mocks.diff).not.toHaveBeenCalledWith(TOOLBOX_ID, 3, 4);
  expect(
    screen.getByText("Parameter 'id' type narrowed from string to number"),
  ).toBeInTheDocument();
  expect(screen.getByText("Changed")).toBeInTheDocument();
  expect(screen.getAllByText("Major").length).toBeGreaterThan(0);
});

it("shows the stored selector range and its resolution in the used-by list", async () => {
  const AGENT_ID = "agt_01900000-0000-7000-8000-000000000011";
  mocks.specs.mockResolvedValue([
    {
      spec: AgentSpec.Info.parse({
        id: AGENT_ID,
        name: "agent-one",
        tools: [{ toolbox: TOOLBOX_ID, version: "^1.0" }],
      }),
      errors: [],
    },
  ]);
  mocks.version.mockImplementation(async (_id: string, version: number) =>
    versionDetail(version, version === 3 ? "draft" : "published", {
      references:
        version === 2
          ? [
              {
                agentID: AGENT_ID,
                agentName: "agent-one",
                version: 2,
                tools: [],
              },
            ]
          : [],
    }),
  );
  renderPanel({ user: admin, initial: detail({ ownerID: null }) });
  await listed();
  await choose(2, "View version 2");

  expect(await screen.findByText("^1.0")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "agent-one" })).toBeInTheDocument();
  expect(screen.getByText("^1.0").closest("li")).toHaveTextContent(
    "resolves to 1.1.0",
  );
});

it("loads agent definitions for admins only", async () => {
  const view = renderPanel({ user: admin });
  await listed();
  expect(mocks.specs).toHaveBeenCalled();
  view.unmount();
  clearClientCache();
  mocks.specs.mockClear();

  renderPanel({ user: alice });
  await listed();
  expect(mocks.specs).not.toHaveBeenCalled();
});

it("shows a contributor each referencing agent with its stored selector", async () => {
  mocks.version.mockResolvedValue(
    versionDetail(2, "published", {
      references: [
        {
          agentID: "agt_01900000-0000-7000-8000-000000000011",
          agentName: "agent-one",
          version: "^1.0.0",
          tools: [],
        },
      ],
    }),
  );
  renderPanel({ user: alice });
  await listed();
  await choose(2, "View version 2");

  expect(
    await screen.findByRole("link", { name: "agent-one" }),
  ).toBeInTheDocument();
  expect(screen.getByText("^1.0.0")).toBeInTheDocument();
});

it("offers a workspace viewer no review or lifecycle actions on their toolbox", async () => {
  mocks.versions.mockResolvedValue([versionSummary(1, "published")]);
  renderEditor({
    user: inWorkspace(alice, "viewer"),
    initial: detail({ ownerID: ALICE_ID, reviewState: null, review: null }),
  });
  await listed();
  expect(screen.getAllByText(VIEWER_HINT).length).toBeGreaterThan(0);
  expect(
    screen.queryByRole("button", { name: "Submit for review" }),
  ).toBeNull();
});
