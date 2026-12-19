import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  ADMIN_ID,
  ALICE_ID,
  REVIEW_ID,
  STAMP,
  TOOLBOX_ID,
  admin,
  alice,
  cleanupVersionsTest,
  detail,
  mocks,
  renderEditor,
  resetVersionsTest,
  reviewRecord,
} from "./versions-test-support";

vi.setConfig({ testTimeout: 20000 });

beforeEach(resetVersionsTest);
afterEach(cleanupVersionsTest);

it("lets a contributor owner submit for review and disables repeat submissions", async () => {
  mocks.submit.mockResolvedValueOnce(reviewRecord({ note: "please review" }));
  renderEditor({
    user: alice,
    initial: detail({ ownerID: ALICE_ID, reviewState: null, review: null }),
  });
  const note = await screen.findByLabelText(/Note for reviewers/);
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  fireEvent.change(note, { target: { value: "  please review  " } });
  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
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
    screen.getByRole("button", { name: "Submit for review" }),
  ).toBeDisabled();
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
    probe: true,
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
  const approveDialog = await screen.findByRole("dialog");
  fireEvent.click(
    within(approveDialog).getByRole("button", { name: "Approve" }),
  );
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
  await waitFor(() => expect(mocks.catalog).toHaveBeenCalledTimes(2));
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
  const rejectDialog = await screen.findByRole("dialog");
  fireEvent.click(within(rejectDialog).getByRole("button", { name: "Reject" }));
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
  const note = await screen.findByLabelText(/Release note/);
  expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled();
  fireEvent.change(note, { target: { value: "  v4 release " } });
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  await waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
  expect(mocks.publish).toHaveBeenCalledWith(TOOLBOX_ID, {
    note: "v4 release",
    expectedDraftVersion: 3,
    expectedPublishedVersion: 2,
  });
  expect(await screen.findByText("Published version v4")).toBeInTheDocument();
  expect(screen.getByLabelText(/Release note/)).toHaveValue("");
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
  await waitFor(() => expect(mocks.catalog).toHaveBeenCalledTimes(2));
});
