import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { ReviewQueue } from "./review-queue";

const mocks = vi.hoisted(() => ({
  queue: vi.fn(),
  toolboxes: vi.fn(),
  replace: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/reviews",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    review: {
      queue: (...args: unknown[]) => mocks.queue(...args),
    },
    toolbox: {
      list: (...args: unknown[]) => mocks.toolboxes(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000001";
const MISSING_TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000009";
const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000001";
const OTHER_REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000002";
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

const contributor = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const ordersSummary = Toolbox.Summary.parse({
  id: TOOLBOX_ID,
  name: "orders",
  description: "Read orders.",
  category: "sales",
  prefix: "orders",
  enabled: true,
  draftVersion: 3,
  publishedVersion: 2,
  publishedOperations: [],
  ownerID: ALICE_ID,
  ownerName: "Alice",
  reviewState: "pending",
  updatedAt: STAMP,
});

function pendingReview(
  overrides: Partial<ToolboxReview.Record> = {},
): ToolboxReview.Record {
  return ToolboxReview.Record.parse({
    id: REVIEW_ID,
    toolboxID: TOOLBOX_ID,
    version: 3,
    hash: HASH,
    submitterID: ALICE_ID,
    submitterName: "Alice",
    state: "pending",
    note: "Please review",
    decisionNote: null,
    reviewerID: null,
    reviewerName: null,
    publishedVersion: null,
    createdAt: STAMP,
    decidedAt: null,
    ...overrides,
  });
}

function approvedReview(
  overrides: Partial<ToolboxReview.Record> = {},
): ToolboxReview.Record {
  return pendingReview({
    id: OTHER_REVIEW_ID,
    state: "approved",
    reviewerID: ADMIN_ID,
    reviewerName: "Admin",
    decisionNote: "Looks good",
    publishedVersion: 4,
    decidedAt: STAMP,
    ...overrides,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderQueue(
  user: typeof admin | typeof contributor = admin,
  ui = <ReviewQueue />,
) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>{ui}</AuthProvider>,
  );
}

async function pickFilter(option: string) {
  fireEvent.click(
    screen.getByRole("combobox", { name: "Review state filter" }),
  );
  fireEvent.click(await screen.findByText(option));
}

beforeEach(() => {
  clearClientCache();
  mocks.search = "";
  mocks.replace.mockReset();
  mocks.queue.mockReset();
  mocks.toolboxes.mockReset().mockResolvedValue([ordersSummary]);
});

afterEach(() => clearClientCache());

describe("ReviewQueue", () => {
  it("shows a loading skeleton until the queue resolves", async () => {
    const queue = deferred<ToolboxReview.Record[]>();
    mocks.queue.mockReturnValue(queue.promise);
    renderQueue();

    const table = screen.getByRole("table", {
      name: "Toolbox review queue",
    });
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(4);

    queue.resolve([pendingReview()]);
    expect(
      await screen.findByRole("link", { name: "orders" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: "Toolbox review queue" }),
    ).not.toHaveAttribute("aria-busy");
  });

  it("lists pending reviews with joined toolbox summaries and accessible table semantics", async () => {
    mocks.queue.mockResolvedValue([
      pendingReview(),
      pendingReview({
        id: OTHER_REVIEW_ID,
        toolboxID: MISSING_TOOLBOX_ID,
        version: 1,
        hash: "b".repeat(64),
        note: null,
      }),
    ]);
    renderQueue();

    const table = await screen.findByRole("table", {
      name: "Toolbox review queue",
    });
    expect(mocks.queue).toHaveBeenCalledWith({ state: "pending" });
    expect(mocks.toolboxes).toHaveBeenCalledTimes(1);

    const scrollRegion = screen.getByRole("region", {
      name: "Scrollable Toolbox review queue table",
    });
    expect(scrollRegion).toHaveAttribute("tabindex", "0");
    for (const header of [
      "Toolbox",
      "Draft",
      "Submitter",
      "Submitted",
      "State",
      "Note",
      "Decision",
      "Actions",
    ]) {
      expect(
        within(table).getByRole("columnheader", { name: header }),
      ).toHaveAttribute("scope", "col");
    }

    const ordersLink = within(table).getByRole("link", { name: "orders" });
    expect(ordersLink).toHaveAttribute(
      "href",
      `/toolboxes/${TOOLBOX_ID}?tab=versions`,
    );
    expect(within(table).getAllByText("orders")).toHaveLength(2);
    expect(within(table).getByText("Owner: Alice")).toBeInTheDocument();
    expect(within(table).getByText("v3")).toBeInTheDocument();
    expect(within(table).getByText(HASH)).toBeInTheDocument();
    expect(within(table).getAllByText("v1").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Alice")).toHaveLength(2);
    expect(within(table).getByText("Please review")).toBeInTheDocument();
    expect(within(table).getAllByText("Pending review").length).toBeGreaterThan(
      0,
    );
    expect(
      within(table).getAllByText("Pending decision").length,
    ).toBeGreaterThan(0);
    expect(
      table.querySelector(`time[datetime="${STAMP}"]`),
    ).toBeInTheDocument();

    expect(
      within(table).getByRole("link", { name: "Review orders v3" }),
    ).toHaveAttribute("href", `/toolboxes/${TOOLBOX_ID}?tab=versions`);
    expect(
      within(table).queryByRole("button", { name: "Approve orders v3" }),
    ).toBeNull();
    expect(
      within(table).queryByRole("button", { name: "Reject orders v3" }),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    const missingLink = within(table).getByRole("link", {
      name: MISSING_TOOLBOX_ID,
    });
    expect(missingLink).toHaveAttribute(
      "href",
      `/toolboxes/${MISSING_TOOLBOX_ID}?tab=versions`,
    );
    expect(
      within(table).getByRole("link", {
        name: `Review ${MISSING_TOOLBOX_ID} v1`,
      }),
    ).toBeInTheDocument();
    expect(within(table).getByText("Owner: —")).toBeInTheDocument();
  });

  it("restores an approved filter from the URL and shows decision details", async () => {
    mocks.search = "state=approved";
    mocks.queue.mockResolvedValue([approvedReview()]);
    renderQueue();

    const table = await screen.findByRole("table", {
      name: "Toolbox review queue",
    });
    expect(mocks.queue).toHaveBeenCalledWith({ state: "approved" });
    expect(
      within(table).queryByRole("button", { name: "Approve orders v3" }),
    ).toBeNull();
    expect(within(table).queryByRole("link", { name: /Review/ })).toBeNull();
    expect(
      within(table).getByRole("link", { name: "Open orders" }),
    ).toHaveAttribute("href", `/toolboxes/${TOOLBOX_ID}?tab=versions`);
    expect(within(table).getByText("Reviewed by Admin")).toBeInTheDocument();
    expect(
      within(table).getByText("Decision note: Looks good"),
    ).toBeInTheDocument();
    expect(within(table).getByText("Published v4")).toBeInTheDocument();
    expect(within(table).getByText("Approved")).toBeInTheDocument();
  });

  it.each([
    ["rejected", "Rejected", "Needs more tests", "red"],
    ["superseded", "Superseded", "Replaced by a newer draft", "gray"],
  ] as const)(
    "restores the %s filter and shows decided history without pending actions",
    async (state, label, decisionNote, color) => {
      mocks.search = `state=${state}`;
      mocks.queue.mockResolvedValue([
        pendingReview({
          id: OTHER_REVIEW_ID,
          state,
          reviewerID: ADMIN_ID,
          reviewerName: "Admin",
          decisionNote,
          decidedAt: STAMP,
        }),
      ]);
      renderQueue();

      const table = await screen.findByRole("table", {
        name: "Toolbox review queue",
      });
      expect(mocks.queue).toHaveBeenCalledWith({ state });
      expect(
        within(table).queryByRole("button", { name: /Approve/ }),
      ).toBeNull();
      expect(
        within(table).queryByRole("button", { name: /Reject/ }),
      ).toBeNull();
      const badge = within(table)
        .getByText(label)
        .closest("[data-status-color]");
      expect(badge).toHaveAttribute("data-status-color", color);
      expect(within(table).getByText("Reviewed by Admin")).toBeInTheDocument();
      expect(
        within(table).getByText(`Decision note: ${decisionNote}`),
      ).toBeInTheDocument();
      expect(within(table).queryByText(/Published v/)).toBeNull();
    },
  );

  it.each(["rejected", "superseded"] as const)(
    "shows the %s empty state with a clear action",
    async (state) => {
      mocks.search = `state=${state}`;
      mocks.queue.mockResolvedValue([]);
      renderQueue();

      const title =
        state === "rejected" ? "No rejected reviews" : "No superseded reviews";
      expect(await screen.findByText(title)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(mocks.replace).toHaveBeenCalledWith("/reviews", { scroll: false });
    },
  );

  it("uses an empty query for all states and defaults unknown states to pending", async () => {
    mocks.search = "state=all";
    mocks.queue.mockResolvedValue([pendingReview()]);
    const first = renderQueue();
    expect(
      await screen.findByRole("link", { name: "orders" }),
    ).toBeInTheDocument();
    expect(mocks.queue).toHaveBeenCalledWith({});
    const allQuery = mocks.queue.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(allQuery).not.toHaveProperty("state");
    first.unmount();
    clearClientCache();

    mocks.queue.mockReset();
    mocks.search = "state=bogus&unknown=1";
    mocks.queue.mockResolvedValue([pendingReview()]);
    renderQueue();
    expect(
      await screen.findByRole("link", { name: "orders" }),
    ).toBeInTheDocument();
    expect(mocks.queue).toHaveBeenCalledWith({ state: "pending" });
  });

  it("writes filter changes to the URL and resets to the default path", async () => {
    mocks.queue.mockResolvedValue([pendingReview()]);
    renderQueue();
    await screen.findByRole("link", { name: "orders" });

    await pickFilter("Approved");
    expect(mocks.replace).toHaveBeenCalledWith("/reviews?state=approved", {
      scroll: false,
    });
  });

  it("shows per-state empty states and a filtered empty with clear action", async () => {
    mocks.queue.mockResolvedValue([]);
    const pending = renderQueue();
    expect(await screen.findByText("No pending reviews")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Submitted toolbox drafts waiting for an admin decision appear here.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    pending.unmount();
    clearClientCache();

    mocks.search = "state=all";
    mocks.queue.mockReset().mockResolvedValue([]);
    const all = renderQueue();
    expect(await screen.findByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    all.unmount();
    clearClientCache();

    mocks.search = "state=approved";
    mocks.queue.mockReset().mockResolvedValue([]);
    renderQueue();
    expect(await screen.findByText("No approved reviews")).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Clear filters" });
    fireEvent.click(clear);
    expect(mocks.replace).toHaveBeenCalledWith("/reviews", { scroll: false });
  });

  it("shows a load error with retry that reloads the queue", async () => {
    mocks.queue
      .mockRejectedValueOnce(new Error("Queue offline"))
      .mockResolvedValueOnce([pendingReview()]);
    renderQueue();

    expect(await screen.findByText("Queue offline")).toBeInTheDocument();
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("link", { name: "orders" }),
    ).toBeInTheDocument();
    expect(mocks.toolboxes).toHaveBeenCalledTimes(1);
  });

  it("falls back to toolbox IDs and offers a retry when summaries fail", async () => {
    mocks.queue.mockResolvedValue([pendingReview()]);
    mocks.toolboxes
      .mockRejectedValueOnce(new Error("Toolboxes offline"))
      .mockResolvedValueOnce([ordersSummary]);
    renderQueue();

    expect(
      await screen.findByRole("link", { name: TOOLBOX_ID }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Could not load toolbox summaries"),
    ).toBeInTheDocument();
    expect(screen.getByText("Toolboxes offline")).toBeInTheDocument();
    expect(
      screen.getByText("Showing toolbox IDs instead of names."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload toolboxes" }));

    await waitFor(() => expect(mocks.toolboxes).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("link", { name: "orders" }),
    ).toBeInTheDocument();
  });

  it("refuses contributors with the AdminOnly message and no admin requests", () => {
    renderQueue(
      contributor,
      <AdminOnly>
        <ReviewQueue />
      </AdminOnly>,
    );

    expect(screen.getByText("Admin role required")).toBeInTheDocument();
    expect(
      screen.getByText("This page is limited to administrators."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Review queue" })).toBeNull();
    expect(mocks.queue).not.toHaveBeenCalled();
    expect(mocks.toolboxes).not.toHaveBeenCalled();
  });

  it("renders Vietnamese copy in the vi locale", async () => {
    mocks.queue.mockResolvedValue([pendingReview()]);
    render(<ReviewQueue />, { locale: "vi" });

    expect(
      await screen.findByRole("heading", { name: "Hàng chờ duyệt" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Duyệt orders v3" }),
    ).toBeInTheDocument();
  });
});
