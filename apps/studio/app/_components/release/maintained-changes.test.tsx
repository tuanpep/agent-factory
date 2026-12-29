import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { inWorkspace } from "@/test/workspace";
import { render } from "@/test/render";
import { ChangeRequests, type ChangeView } from "./changes";
import {
  maintainedChanges,
  type MaintainedChangesApi,
} from "./maintained-changes";

const STAMP = "2026-01-01T00:00:00.000Z";
const AUTHOR_ID = "usr_01900000-0000-7000-8000-000000000002";
const CHANGE_ID = "crq_01900000-0000-7000-8000-000000000003";

const user = { id: AUTHOR_ID, role: "contributor" } as const;

function change(overrides: Partial<ChangeView> = {}): ChangeView {
  return {
    id: CHANGE_ID,
    baseVersion: 1,
    revision: 1,
    state: "submitted",
    title: "Sketch",
    description: "",
    spec: {
      kind: "prompt",
      name: "voice",
      description: "",
      spec: { body: "Two." },
    },
    authorID: AUTHOR_ID,
    authorName: "Alice",
    review: {
      state: "pending",
      revision: 1,
      note: null,
      decisionNote: null,
      reviewerName: null,
      submitterName: "Alice",
    },
    updatedAt: STAMP,
    ...overrides,
  };
}

function makeApi(list: () => Promise<ChangeView[]>) {
  const api: MaintainedChangesApi = {
    list,
    open: vi.fn(),
    update: vi.fn(),
    submit: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    rebase: vi.fn(),
  };
  return api;
}

describe("change requests on maintained resources", () => {
  beforeEach(() => {
    clearClientCache();
    vi.clearAllMocks();
  });

  it("resubmits a submitted change request after an edit makes its review stale", async () => {
    const initial = change();
    const updated = change({
      revision: 2,
      title: "Sketch v2",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const submitted = change({
      revision: 2,
      title: "Sketch v2",
      review: {
        ...initial.review!,
        revision: 2,
      },
    });
    let current = initial;
    const list = vi.fn(async () => [current]);
    const api = makeApi(list);
    const update = api.update as ReturnType<typeof vi.fn>;
    const submit = api.submit as ReturnType<typeof vi.fn>;
    update.mockImplementation(async () => {
      current = updated;
      return updated;
    });
    submit.mockImplementation(async () => {
      current = submitted;
      return submitted;
    });

    render(
      <ChangeRequests
        adapter={maintainedChanges({
          cacheKey: "test:changes:stale",
          api,
          user,
          maintainers: [],
          baseVersion: 1,
        })}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "View change request Sketch" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit change request" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save change request" }),
    );

    await waitFor(() =>
      expect(
        screen.getByText(
          "This change request changed after its review. Submit the current revision again.",
        ),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Submit for review" }),
    );
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(CHANGE_ID, { expectedRevision: 2 }),
    );
  });

  it("does not offer resubmission while a submitted review is current", async () => {
    const list = vi.fn(async () => [change()]);
    const api = makeApi(list);

    render(
      <ChangeRequests
        adapter={maintainedChanges({
          cacheKey: "test:changes:current",
          api,
          user,
          maintainers: [],
          baseVersion: 1,
        })}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "View change request Sketch" }),
    );
    expect(
      screen.queryByRole("button", { name: "Submit for review" }),
    ).not.toBeInTheDocument();
  });
});

it("lets a workspace viewer read change requests without acting on them", async () => {
  const open = change({ state: "open", review: null });
  const adapterFor = (enforced: boolean) =>
    maintainedChanges({
      cacheKey: `test:changes:${enforced}`,
      api: makeApi(async () => [open]),
      user: inWorkspace(user, "viewer", enforced),
      maintainers: [{ id: AUTHOR_ID, name: "Alice" }],
      baseVersion: 1,
    });
  const actions = (enforced: boolean) => {
    const { can } = adapterFor(enforced);
    return [
      can.edit(open),
      can.submit(open),
      can.rebase(open),
      can.decide(change({ authorID: "usr_other" })),
    ];
  };
  expect(actions(true)).toEqual([false, false, false, false]);
  expect(actions(false)).toEqual([true, true, true, true]);

  render(<ChangeRequests adapter={adapterFor(true)} />);
  await screen.findByRole("button", { name: "View change request Sketch" });
  expect(
    screen.queryByRole("button", { name: "Open change request" }),
  ).toBeNull();
});
