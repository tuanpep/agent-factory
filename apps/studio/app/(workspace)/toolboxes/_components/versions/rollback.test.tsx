import { Client } from "@xone/contracts/client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  TOOLBOX_ID,
  admin,
  cleanupVersionsTest,
  detail,
  mocks,
  renderEditor,
  resetVersionsTest,
  versionDetail,
} from "./versions-test-support";

vi.setConfig({ testTimeout: 20000 });

beforeEach(resetVersionsTest);
afterEach(cleanupVersionsTest);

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
  await screen.findByRole("table", { name: "Toolbox versions" });

  fireEvent.click(
    screen.getByRole("button", { name: "Roll back to version 1" }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Roll back to v1?")).toBeInTheDocument();
  expect(within(dialog).getByText("Rollback impact")).toBeInTheDocument();
  expect(
    within(dialog).getAllByRole("link", { name: "agent-one" }),
  ).toHaveLength(1);
  expect(dialog).toHaveTextContent(
    "Pinned to the current published v2 (keeps running it)",
  );
  expect(dialog).toHaveTextContent("orders_get_order, orders_list");
  expect(dialog).toHaveTextContent("Already on v1");
  expect(dialog).toHaveTextContent("Pinned to another version");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mocks.rollback).not.toHaveBeenCalled();

  fireEvent.click(
    screen.getByRole("button", { name: "Roll back to version 1" }),
  );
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
  expect(await screen.findByText("Published version v4")).toBeInTheDocument();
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
  await waitFor(() => expect(mocks.catalog).toHaveBeenCalledTimes(2));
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
  await screen.findByRole("table", { name: "Toolbox versions" });
  fireEvent.click(
    screen.getByRole("button", { name: "Roll back to version 1" }),
  );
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
