import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FormEvent } from "react";

import { render } from "@/test/render";
import { inWorkspace } from "@/test/workspace";
import { clearClientCache } from "@/app/_lib/use-request";
import { ToolboxChanges } from "./toolbox-changes";

const mocks = vi.hoisted(() => ({
  changes: vi.fn(),
  versions: vi.fn(),
  version: vi.fn(),
  openChange: vi.fn(),
  updateChange: vi.fn(),
  runChecks: vi.fn(),
  submitChange: vi.fn(),
  approveChange: vi.fn(),
  rejectChange: vi.fn(),
  rebaseChange: vi.fn(),
  get: vi.fn(),
  replace: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/toolboxes/tbx_01900000-0000-7000-8000-000000000001",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      changes: (...args: unknown[]) => mocks.changes(...args),
      versions: (...args: unknown[]) => mocks.versions(...args),
      version: (...args: unknown[]) => mocks.version(...args),
      openChange: (...args: unknown[]) => mocks.openChange(...args),
      updateChange: (...args: unknown[]) => mocks.updateChange(...args),
      runChecks: (...args: unknown[]) => mocks.runChecks(...args),
      submitChange: (...args: unknown[]) => mocks.submitChange(...args),
      approveChange: (...args: unknown[]) => mocks.approveChange(...args),
      rejectChange: (...args: unknown[]) => mocks.rejectChange(...args),
      rebaseChange: (...args: unknown[]) => mocks.rebaseChange(...args),
      get: (...args: unknown[]) => mocks.get(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000001";
const CHANGE_ID = "crq_01900000-0000-7000-8000-000000000001";
const HASH = "a".repeat(64);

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

function spec(overrides: Partial<Toolbox.Spec> = {}): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name: "orders",
    description: "Read orders.",
    category: "sales",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://orders.example/api",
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
              properties: { id: { type: "string", description: "Order ID" } },
            },
            risk: "read",
          },
        ],
      },
    ],
    ...overrides,
  });
}

function detail(overrides: Partial<Toolbox.Detail> = {}): Toolbox.Detail {
  return Toolbox.Detail.parse({
    id: TOOLBOX_ID,
    spec: spec(),
    draftVersion: 3,
    draftHash: HASH,
    publishedVersion: 2,
    publishedHash: HASH,
    publishedAt: STAMP,
    lastTest: null,
    ownerID: ADMIN_ID,
    ownerName: "Admin",
    visibility: "org",
    maintainers: [{ id: ADMIN_ID, name: "Admin" }],
    reviewState: null,
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  });
}

function change(
  overrides: Partial<Toolbox.ChangeRequest> = {},
): Toolbox.ChangeRequest {
  return Toolbox.ChangeRequest.parse({
    id: CHANGE_ID,
    toolboxID: TOOLBOX_ID,
    baseVersion: 2,
    revision: 1,
    state: "open",
    title: "Better orders",
    description: "Propose better copy.",
    spec: spec({ description: "Better orders lookup." }),
    hash: "b".repeat(64),
    authorID: ALICE_ID,
    authorName: "Alice",
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  });
}

function versionDetail(overrides: Partial<Toolbox.VersionDetail> = {}) {
  return Toolbox.VersionDetail.parse({
    id: TOOLBOX_ID,
    version: 2,
    semver: "0.1.0",
    build: 2,
    status: "published",
    hash: HASH,
    note: null,
    revertedFrom: null,
    deprecatedAt: null,
    yankedAt: null,
    createdAt: STAMP,
    publishedAt: STAMP,
    spec: spec(),
    tools: [],
    tests: [],
    references: [],
    ...overrides,
  });
}

beforeEach(() => {
  clearClientCache();
  mocks.replace.mockReset();
  mocks.changes.mockReset().mockResolvedValue([change()]);
  mocks.versions.mockReset().mockResolvedValue([
    Toolbox.VersionSummary.parse({
      id: TOOLBOX_ID,
      version: 2,
      semver: "0.1.0",
      build: 2,
      status: "published",
      hash: HASH,
      note: null,
      revertedFrom: null,
      deprecatedAt: null,
      yankedAt: null,
      createdAt: STAMP,
      publishedAt: STAMP,
    }),
  ]);
  mocks.version.mockReset().mockResolvedValue(versionDetail());
  mocks.get.mockReset().mockResolvedValue(detail());
  mocks.openChange.mockReset();
  mocks.updateChange.mockReset();
  mocks.runChecks.mockReset();
  mocks.submitChange.mockReset();
  mocks.approveChange.mockReset();
  mocks.rejectChange.mockReset();
  mocks.rebaseChange.mockReset();
});

afterEach(() => clearClientCache());

it("lists change requests and shows the diff, computed bump, outdated base and rebase action", async () => {
  const outdated = change({
    baseVersion: 1,
    conflicts: [
      {
        path: ["description"],
        message: "Changed in both the change request and the published version",
      },
    ],
  });
  mocks.changes.mockResolvedValue([outdated]);
  const view = render(
    <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />,
  );

  expect(await screen.findByText("Better orders")).toBeInTheDocument();
  expect(screen.getByText(/^By Alice · based on v1/)).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "View change request Better orders" }),
  );
  expect(
    (await screen.findAllByText(/Better orders lookup\./)).length,
  ).toBeGreaterThan(0);
  expect(screen.getByText("Suggested bump: patch")).toBeInTheDocument();
  expect(await screen.findByText("Description")).toBeInTheDocument();
  expect(
    screen.getByText(
      "Based on v1; the current published version is v2. Rebase before publishing.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("Rebase conflicts")).toBeInTheDocument();
  expect(
    screen.getByText(
      /Changed in both the change request and the published version/,
    ),
  ).toBeInTheDocument();

  const rebased = change({
    baseVersion: 2,
    revision: 2,
    spec: spec({ description: "Published meanwhile." }),
    conflicts: [],
  });
  mocks.rebaseChange.mockResolvedValue(rebased);
  mocks.changes.mockResolvedValue([rebased]);
  fireEvent.click(
    screen.getByRole("button", { name: "Rebase onto latest published" }),
  );
  await waitFor(() =>
    expect(mocks.rebaseChange).toHaveBeenCalledWith(TOOLBOX_ID, CHANGE_ID, {
      expectedRevision: 1,
    }),
  );
  expect(await screen.findByText("Suggested bump: patch")).toBeInTheDocument();
  expect(view.container).toBeTruthy();
});

it("runs checks, shows test confirmation for maintainers and confirms with the token", async () => {
  mocks.changes.mockResolvedValue([change({ state: "submitted" })]);
  const preview: Toolbox.Check[] = [
    {
      kind: "validation",
      state: "passed",
      revision: 1,
      hash: "b".repeat(64),
      errors: [],
      warnings: [],
      tests: [],
      createdAt: STAMP,
    },
    {
      kind: "lint",
      state: "failed",
      revision: 1,
      hash: "b".repeat(64),
      errors: [{ path: ["description"], message: "Describe it" }],
      warnings: [],
      tests: [],
      createdAt: STAMP,
    },
    {
      kind: "test",
      state: "failed",
      revision: 1,
      hash: "b".repeat(64),
      errors: [],
      warnings: [],
      tests: [
        {
          index: 0,
          operation: "get_order",
          passed: true,
          confirmationRequired: false,
          result: {
            passed: true,
            confirmationRequired: false,
            operation: "get_order",
            request: {
              method: "GET",
              url: "https://orders.example",
              headers: {},
            },
            output: '{"id":"1"}',
          },
        },
        {
          index: 1,
          operation: "save_order",
          passed: false,
          confirmationRequired: true,
          result: {
            passed: false,
            confirmationRequired: true,
            confirmationToken: "token-1",
            operation: "save_order",
            request: {
              method: "POST",
              url: "https://orders.example",
              headers: {},
            },
          },
        },
      ],
      createdAt: STAMP,
    },
  ];
  mocks.runChecks.mockResolvedValueOnce(preview).mockResolvedValueOnce(
    preview.map((entry) =>
      entry.kind === "test"
        ? {
            ...entry,
            state: "passed",
            tests: entry.tests.map((test) => ({
              ...test,
              passed: true,
              confirmationRequired: false,
            })),
          }
        : entry,
    ),
  );
  render(
    <ToolboxChanges detail={detail()} user={admin} onDetailChange={vi.fn()} />,
  );

  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Run checks" }));
  await waitFor(() =>
    expect(mocks.runChecks).toHaveBeenCalledWith(TOOLBOX_ID, CHANGE_ID),
  );
  expect(await screen.findByText("Validation")).toBeInTheDocument();
  expect(screen.getByText("Saved tests")).toBeInTheDocument();
  expect(screen.getByText("get_order")).toBeInTheDocument();
  expect(screen.getByText("save_order")).toBeInTheDocument();
  expect(screen.getByText(/Describe it/)).toBeInTheDocument();
  expect(
    screen.getByText(
      "Write test cases need a maintainer to confirm the previewed requests.",
    ),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Confirm and run" }));
  await waitFor(() =>
    expect(mocks.runChecks).toHaveBeenLastCalledWith(TOOLBOX_ID, CHANGE_ID, {
      confirm: true,
      confirmationToken: "token-1",
    }),
  );
  expect((await screen.findAllByText("Passed")).length).toBeGreaterThan(0);
});

it("hides write confirmation from a contributor who does not maintain the toolbox", async () => {
  mocks.changes.mockResolvedValue([change({ state: "submitted" })]);
  mocks.runChecks.mockResolvedValue([
    {
      kind: "test",
      state: "failed",
      revision: 1,
      hash: "b".repeat(64),
      errors: [],
      warnings: [],
      tests: [
        {
          index: 0,
          operation: "save_order",
          passed: false,
          confirmationRequired: true,
          result: {
            passed: false,
            confirmationRequired: true,
            confirmationToken: "token-1",
            operation: "save_order",
            request: {
              method: "POST",
              url: "https://orders.example",
              headers: {},
            },
          },
        },
      ],
      createdAt: STAMP,
    },
  ]);
  render(
    <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Run checks" }));
  expect(
    await screen.findByText(
      "Only a maintainer or admin can confirm write tests.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm and run" })).toBeNull();
});

it("opens a change request from the published base version", async () => {
  const created = change({
    id: "crq_01900000-0000-7000-8000-000000000002",
    title: "New request",
    revision: 1,
  });
  mocks.changes.mockResolvedValue([]);
  mocks.openChange.mockResolvedValue(created);
  render(
    <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />,
  );

  fireEvent.click(
    await screen.findByRole("button", { name: "Open change request" }),
  );
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Title"), {
    target: { value: "New request" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Open" }));
  await waitFor(() =>
    expect(mocks.openChange).toHaveBeenCalledWith(TOOLBOX_ID, {
      baseVersion: 2,
      title: "New request",
    }),
  );
  expect(mocks.replace).toHaveBeenCalledWith(
    `/toolboxes/${TOOLBOX_ID}?tab=changes&change=${created.id}`,
    { scroll: false },
  );
});

it("submits the selected change request for review", async () => {
  const submitted = change({
    state: "submitted",
    review: ToolboxReview.Record.parse({
      id: "tbr_01900000-0000-7000-8000-000000000001",
      toolboxID: TOOLBOX_ID,
      version: 2,
      hash: "b".repeat(64),
      submitterID: ALICE_ID,
      submitterName: "Alice",
      state: "pending",
      note: "Please review",
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      changeID: CHANGE_ID,
      revision: 1,
      createdAt: STAMP,
      decidedAt: null,
    }),
  });
  mocks.changes.mockResolvedValue([change()]);
  mocks.submitChange.mockResolvedValue(submitted);
  render(
    <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  fireEvent.change(screen.getByLabelText("Note (optional)"), {
    target: { value: "Please review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
  await waitFor(() =>
    expect(mocks.submitChange).toHaveBeenCalledWith(TOOLBOX_ID, CHANGE_ID, {
      expectedRevision: 1,
      note: "Please review",
    }),
  );
});

it("lets the author edit a change request and an admin approve a submitted one", async () => {
  const actor = alice;
  mocks.changes.mockResolvedValue([change()]);
  mocks.updateChange.mockResolvedValue(
    change({
      revision: 2,
      spec: spec({ description: "Edited spec." }),
    }),
  );
  const view = render(
    <ToolboxChanges detail={detail()} user={actor} onDetailChange={vi.fn()} />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit change request" }));
  const editDialog = await screen.findByRole("dialog");
  const specField = within(editDialog).getByLabelText("Definition (JSON)");
  fireEvent.change(specField, {
    target: {
      value: JSON.stringify(spec({ description: "Edited spec." })),
    },
  });
  fireEvent.click(
    within(editDialog).getByRole("button", { name: "Save change request" }),
  );
  await waitFor(() =>
    expect(mocks.updateChange).toHaveBeenCalledWith(
      TOOLBOX_ID,
      CHANGE_ID,
      expect.objectContaining({
        expectedRevision: 1,
        description: "Edited spec.",
      }),
    ),
  );
  view.unmount();
  clearClientCache();

  const submitted = change({ state: "submitted" });
  mocks.changes.mockResolvedValue([submitted]);
  mocks.submitChange.mockResolvedValue({
    ...submitted,
    review: ToolboxReview.Record.parse({
      id: "tbr_01900000-0000-7000-8000-000000000001",
      toolboxID: TOOLBOX_ID,
      version: 2,
      hash: "b".repeat(64),
      submitterID: ALICE_ID,
      submitterName: "Alice",
      state: "pending",
      note: "Please review",
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      changeID: CHANGE_ID,
      revision: 1,
      createdAt: STAMP,
      decidedAt: null,
    }),
  });
  mocks.get.mockResolvedValue(detail({ publishedVersion: 3 }));
  mocks.approveChange.mockResolvedValue(
    change({
      state: "approved",
      review: {
        id: "tbr_01900000-0000-7000-8000-000000000001",
        toolboxID: TOOLBOX_ID,
        version: 2,
        hash: "b".repeat(64),
        submitterID: ALICE_ID,
        submitterName: "Alice",
        state: "pending",
        note: "Please review",
        decisionNote: null,
        reviewerID: null,
        reviewerName: null,
        publishedVersion: null,
        changeID: CHANGE_ID,
        revision: 1,
        createdAt: STAMP,
        decidedAt: null,
      },
    }),
  );
  const onDetailChange = vi.fn();
  render(
    <ToolboxChanges
      detail={detail()}
      user={admin}
      onDetailChange={onDetailChange}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  expect(await screen.findByText("Decision")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() =>
    expect(mocks.approveChange).toHaveBeenCalledWith(TOOLBOX_ID, CHANGE_ID, {
      expectedRevision: 1,
    }),
  );
  await waitFor(() =>
    expect(onDetailChange).toHaveBeenCalledWith(
      expect.objectContaining({ publishedVersion: 3 }),
    ),
  );
});

it("lets the author resubmit an edited submitted change request", async () => {
  const staleReview = ToolboxReview.Record.parse({
    id: "tbr_01900000-0000-7000-8000-000000000001",
    toolboxID: TOOLBOX_ID,
    version: 2,
    hash: "b".repeat(64),
    submitterID: ALICE_ID,
    submitterName: "Alice",
    state: "pending",
    note: "Please review",
    decisionNote: null,
    reviewerID: null,
    reviewerName: null,
    publishedVersion: null,
    changeID: CHANGE_ID,
    revision: 1,
    createdAt: STAMP,
    decidedAt: null,
  });
  const edited = change({
    state: "submitted",
    revision: 2,
    review: staleReview,
  });
  mocks.changes.mockResolvedValue([edited]);
  mocks.submitChange.mockResolvedValue(edited);
  render(
    <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  expect(
    await screen.findByText(
      "This change request changed after its review. Submit the current revision again.",
    ),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
  await waitFor(() =>
    expect(mocks.submitChange).toHaveBeenCalledWith(TOOLBOX_ID, CHANGE_ID, {
      expectedRevision: 2,
    }),
  );
});

it("keeps modal change form submits from bubbling into an enclosing editor form", async () => {
  const outerSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  });
  const created = change({ title: "New request" });
  mocks.changes.mockResolvedValue([]);
  mocks.openChange.mockResolvedValue(created);
  render(
    <form onSubmit={outerSubmit}>
      <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />
    </form>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Open change request" }),
  );
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Title"), {
    target: { value: "New request" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Open" }));
  await waitFor(() =>
    expect(mocks.openChange).toHaveBeenCalledWith(TOOLBOX_ID, {
      baseVersion: 2,
      title: "New request",
    }),
  );
  expect(outerSubmit).not.toHaveBeenCalled();
});

it("keeps edit modal submits from bubbling and preserves the change description", async () => {
  const outerSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  });
  mocks.changes.mockResolvedValue([change()]);
  mocks.updateChange.mockResolvedValue(
    change({ revision: 2, title: "Renamed request" }),
  );
  render(
    <form onSubmit={outerSubmit}>
      <ToolboxChanges detail={detail()} user={alice} onDetailChange={vi.fn()} />
    </form>,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit change request" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Title"), {
    target: { value: "Renamed request" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Save change request" }),
  );
  await waitFor(() => expect(mocks.updateChange).toHaveBeenCalled());
  const payload = mocks.updateChange.mock.calls[0]?.[2] as Record<
    string,
    unknown
  >;
  expect(payload.title).toBe("Renamed request");
  expect(payload).not.toHaveProperty("description");
  expect(outerSubmit).not.toHaveBeenCalled();
});

it("lets a workspace viewer read change requests without acting on them", async () => {
  mocks.changes.mockResolvedValue([
    change({ state: "open", authorID: ALICE_ID }),
  ]);
  render(
    <ToolboxChanges
      detail={detail()}
      user={inWorkspace(alice, "viewer")}
      onDetailChange={vi.fn()}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "View change request Better orders",
    }),
  );
  for (const name of [
    "Open change request",
    "Edit change request",
    "Submit for review",
    "Run checks",
  ])
    expect(screen.queryByRole("button", { name })).toBeNull();
});
