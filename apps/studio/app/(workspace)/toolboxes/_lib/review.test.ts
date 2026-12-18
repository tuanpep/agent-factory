import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  canApprove,
  canDirectPublish,
  canManageToolbox,
  canRollback,
  canSubmit,
  conflictFromFailure,
  decideReviewInput,
  isAdmin,
  ownsToolbox,
  publishInput,
  queueDecisionInput,
  reviewStateColor,
  rollbackInput,
  submitReviewInput,
} from "./review";

it("mirrors the server role rules for toolbox actions", () => {
  const admin = { id: "usr_admin", role: "admin" as const };
  const alice = { id: "usr_alice", role: "contributor" as const };
  const bob = { id: "usr_bob", role: "contributor" as const };

  expect(isAdmin(admin)).toBe(true);
  expect(isAdmin(alice)).toBe(false);
  expect(ownsToolbox(alice, alice.id)).toBe(true);
  expect(ownsToolbox(alice, bob.id)).toBe(false);
  expect(canManageToolbox(admin, bob.id)).toBe(true);
  expect(canManageToolbox(alice, alice.id)).toBe(true);
  expect(canManageToolbox(alice, bob.id)).toBe(false);
  expect(canDirectPublish(admin, { ownerID: null })).toBe(true);
  expect(canDirectPublish(admin, { ownerID: alice.id })).toBe(false);
  expect(canRollback(alice, { ownerID: alice.id })).toBe(false);
  expect(canSubmit(alice, { ownerID: alice.id, reviewState: null })).toBe(true);
  expect(canSubmit(alice, { ownerID: alice.id, reviewState: "pending" })).toBe(
    false,
  );
  expect(canApprove(admin, { state: "pending" })).toBe(true);
  expect(canApprove(alice, { state: "pending" })).toBe(false);
});

it("maps review states to badge colours", () => {
  expect(reviewStateColor("approved")).toBe("green");
  expect(reviewStateColor("rejected")).toBe("red");
  expect(reviewStateColor("pending")).toBe("yellow");
  expect(reviewStateColor("superseded")).toBe("gray");
  expect(reviewStateColor(null)).toBe("gray");
  expect(reviewStateColor(undefined)).toBe("gray");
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
  expect(decideReviewInput(" approved ", { draftVersion: 2 })).toEqual({
    input: { note: "approved", expectedDraftVersion: 2 },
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
  const empty = queueDecisionInput({ version: 4 }, "   ");
  expect(empty).toEqual({ input: { expectedDraftVersion: 4 } });
});

it("builds validated publish inputs with an optional note", () => {
  expect(
    publishInput("  release 4 ", { draftVersion: 3, publishedVersion: 2 }),
  ).toEqual({
    input: {
      note: "release 4",
      expectedDraftVersion: 3,
      expectedPublishedVersion: 2,
    },
  });
  expect(
    publishInput("   ", { draftVersion: 3, publishedVersion: null }),
  ).toEqual({
    input: { expectedDraftVersion: 3, expectedPublishedVersion: null },
  });
  expect(publishInput("", {})).toEqual({ input: {} });
  const tooLong = publishInput("x".repeat(501), { draftVersion: 1 });
  expect(tooLong).toHaveProperty("issues");
  if ("issues" in tooLong) expect(tooLong.issues).toHaveProperty("note");
});

it("builds validated rollback inputs with expected versions", () => {
  expect(rollbackInput(2, { draftVersion: 3, publishedVersion: 4 })).toEqual({
    input: {
      version: 2,
      expectedDraftVersion: 3,
      expectedPublishedVersion: 4,
    },
  });
  expect(rollbackInput(2, { draftVersion: 3 })).toEqual({
    input: { version: 2, expectedDraftVersion: 3 },
  });
  expect(rollbackInput(2, {})).toEqual({ input: { version: 2 } });
  const invalid = rollbackInput(0, { draftVersion: 1 });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) expect(invalid.issues).toHaveProperty("version");
});

it("extracts typed conflicts from failed review requests", () => {
  const spec = Toolbox.Spec.parse({ name: "orders", prefix: "orders" });
  const current = Toolbox.Detail.parse({
    id: "tbx_00000000-0000-7000-8000-000000000001",
    spec,
    draftVersion: 4,
    draftHash: "a".repeat(64),
    publishedVersion: 2,
    publishedHash: "b".repeat(64),
    publishedAt: "2026-01-01T00:00:00.000Z",
    lastTest: null,
    ownerID: null,
    ownerName: null,
    reviewState: null,
    review: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const conflict = conflictFromFailure(
    new Client.Error(
      409,
      "Conflict on publish",
      [{ path: ["expectedDraftVersion"], message: "Draft is at version 4" }],
      current,
    ),
  );
  expect(conflict).toMatchObject({
    fields: [{ path: ["expectedDraftVersion"] }],
    current: { draftVersion: 4, publishedVersion: 2 },
  });
  expect(conflictFromFailure(new Client.Error(400, "Invalid"))).toBeUndefined();
  expect(
    conflictFromFailure(new Client.Error(409, "Conflict", [], { nope: true })),
  ).toBeUndefined();
  expect(conflictFromFailure(new Error("network"))).toBeUndefined();
});
