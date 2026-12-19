import { Client } from "@xone/contracts/client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  ALICE_ID,
  BOB_ID,
  admin,
  alice,
  cleanupVersionsTest,
  detail,
  mocks,
  renderEditor,
  renderPanel,
  resetVersionsTest,
  spec,
} from "./versions-test-support";

vi.setConfig({ testTimeout: 20000 });

beforeEach(resetVersionsTest);
afterEach(cleanupVersionsTest);

it("disables publish and submit with reasons while the draft is dirty", async () => {
  const first = renderPanel({
    user: admin,
    initial: detail({ ownerID: null }),
    dirty: true,
  });
  await screen.findByRole("table", { name: "Toolbox versions" });
  expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
  expect(
    screen.getByText("Save the draft before publishing."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Roll back to version 1" }),
  ).toBeEnabled();
  first.unmount();
  cleanupVersionsTest();

  const second = renderPanel({
    user: alice,
    initial: detail({ ownerID: ALICE_ID }),
    dirty: true,
  });
  await screen.findByRole("table", { name: "Toolbox versions" });
  expect(
    screen.getByRole("button", { name: "Submit for review" }),
  ).toBeDisabled();
  expect(
    screen.getByText("Save the draft before submitting for review."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Roll back to version 1" }),
  ).toBeNull();
  second.unmount();
});

it("shows read-only hints for contributors who do not own the toolbox and for admins on contributor toolboxes", async () => {
  const first = renderPanel({
    user: alice,
    initial: detail({ ownerID: BOB_ID }),
  });
  await screen.findByRole("table", { name: "Toolbox versions" });
  expect(
    screen.getByText(
      "Only the toolbox owner can submit this draft for review.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Submit for review" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Roll back to version 1" }),
  ).toBeNull();
  first.unmount();
  cleanupVersionsTest();

  const second = renderPanel({
    user: admin,
    initial: detail({ ownerID: ALICE_ID }),
  });
  await screen.findByRole("table", { name: "Toolbox versions" });
  expect(
    screen.getByText(
      "This toolbox belongs to a contributor. Ask the owner to submit the draft for review.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Roll back to version 1" }),
  ).toBeNull();
  second.unmount();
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
  await screen.findByLabelText(/Release note/);
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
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
