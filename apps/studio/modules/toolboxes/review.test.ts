import { expect, it } from "vitest";

import {
  canApprove,
  canDirectPublish,
  canSubmit,
  decideReviewInput,
  queueDecisionInput,
  reviewStateColor,
  submitReviewInput,
} from "./review";

const admin = { id: "usr_admin", role: "admin" as const };
const alice = { id: "usr_alice", role: "contributor" as const };
const bob = { id: "usr_bob", role: "contributor" as const };

it("allows direct publish only for admins on legacy or their own toolboxes", () => {
  expect(canDirectPublish(admin, { ownerID: null })).toBe(true);
  expect(canDirectPublish(admin, { ownerID: admin.id })).toBe(true);
  expect(canDirectPublish(admin, { ownerID: alice.id })).toBe(false);
  expect(canDirectPublish(admin, undefined)).toBe(false);
  expect(canDirectPublish(alice, { ownerID: alice.id })).toBe(false);
  expect(canDirectPublish(alice, { ownerID: null })).toBe(false);
});

it("lets contributors submit only their own non-pending toolbox", () => {
  expect(canSubmit(alice, { ownerID: alice.id, reviewState: null })).toBe(true);
  expect(canSubmit(alice, { ownerID: alice.id, reviewState: "rejected" })).toBe(
    true,
  );
  expect(canSubmit(alice, { ownerID: alice.id, reviewState: "pending" })).toBe(
    false,
  );
  expect(canSubmit(alice, { ownerID: bob.id, reviewState: null })).toBe(false);
  expect(canSubmit(alice, { ownerID: null, reviewState: null })).toBe(false);
  expect(canSubmit(admin, { ownerID: admin.id, reviewState: null })).toBe(
    false,
  );
  expect(canSubmit(alice, undefined)).toBe(false);
});

it("lets only admins decide a pending review", () => {
  expect(canApprove(admin, { state: "pending" })).toBe(true);
  expect(canApprove(admin, { state: "approved" })).toBe(false);
  expect(canApprove(admin, null)).toBe(false);
  expect(canApprove(alice, { state: "pending" })).toBe(false);
});

it("maps review states to badge colors", () => {
  expect(reviewStateColor("pending")).toBe("yellow");
  expect(reviewStateColor("approved")).toBe("green");
  expect(reviewStateColor("rejected")).toBe("red");
  expect(reviewStateColor("superseded")).toBe("gray");
  expect(reviewStateColor(null)).toBe("gray");
});

it("builds validated submit and decision inputs", () => {
  expect(
    submitReviewInput("  please review ", {
      draftVersion: 3,
      publishedVersion: null,
    }),
  ).toEqual({
    input: {
      note: "please review",
      expectedDraftVersion: 3,
      expectedPublishedVersion: null,
    },
  });
  expect(
    submitReviewInput("", { draftVersion: 1, publishedVersion: 2 }),
  ).toEqual({
    input: { expectedDraftVersion: 1, expectedPublishedVersion: 2 },
  });
  const tooLong = submitReviewInput("x".repeat(501), { draftVersion: 1 });
  expect(tooLong).toHaveProperty("issues");
  if ("issues" in tooLong) expect(tooLong.issues).toHaveProperty("note");
  const missingVersion = decideReviewInput("ok", {});
  expect(missingVersion).toHaveProperty("issues");
  if ("issues" in missingVersion) {
    expect(missingVersion.issues).toHaveProperty("expectedDraftVersion");
  }
});

it("uses the reviewed draft version for queue decisions and omits published", () => {
  const result = queueDecisionInput({ version: 4 }, " ok ");
  expect(result).toEqual({
    input: { note: "ok", expectedDraftVersion: 4 },
  });
  expect(result).not.toHaveProperty("input.expectedPublishedVersion");
});
