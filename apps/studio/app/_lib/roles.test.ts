import { expect, it } from "vitest";
import { inWorkspace } from "@/test/workspace";

import {
  canApprove,
  canDirectPublish,
  canManageToolbox,
  canRollback,
  canSubmit,
  isAdmin,
  ownsToolbox,
} from "./roles";

const admin = { id: "usr_admin", role: "admin" as const };
const alice = { id: "usr_alice", role: "contributor" as const };
const bob = { id: "usr_bob", role: "contributor" as const };

it("recognizes admins and owners", () => {
  expect(isAdmin(admin)).toBe(true);
  expect(isAdmin(alice)).toBe(false);
  expect(ownsToolbox(alice, alice.id)).toBe(true);
  expect(ownsToolbox(alice, bob.id)).toBe(false);
  expect(ownsToolbox(alice, null)).toBe(false);
  expect(ownsToolbox(alice, undefined)).toBe(false);
});

it("manages only own or any admin-owned toolboxes", () => {
  expect(canManageToolbox(admin, bob.id)).toBe(true);
  expect(canManageToolbox(admin, null)).toBe(true);
  expect(canManageToolbox(alice, alice.id)).toBe(true);
  expect(canManageToolbox(alice, bob.id)).toBe(false);
  expect(canManageToolbox(alice, null)).toBe(false);
  expect(canManageToolbox(alice, undefined)).toBe(false);
});

it("allows direct publish and rollback only for admins on legacy or own toolboxes", () => {
  for (const check of [canDirectPublish, canRollback]) {
    expect(check(admin, { ownerID: null })).toBe(true);
    expect(check(admin, { ownerID: admin.id })).toBe(true);
    expect(check(admin, { ownerID: alice.id })).toBe(false);
    expect(check(admin, undefined)).toBe(false);
    expect(check(alice, { ownerID: alice.id })).toBe(false);
    expect(check(alice, { ownerID: null })).toBe(false);
  }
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
  expect(canApprove(admin, { state: "rejected" })).toBe(false);
  expect(canApprove(admin, { state: "superseded" })).toBe(false);
  expect(canApprove(admin, null)).toBe(false);
  expect(canApprove(admin, undefined)).toBe(false);
  expect(canApprove(alice, { state: "pending" })).toBe(false);
});

it("withholds toolbox management from an owner who is a workspace viewer", () => {
  const viewer = inWorkspace(alice, "viewer");
  const off = inWorkspace(alice, "viewer", false);
  expect(canManageToolbox(viewer, alice.id)).toBe(false);
  expect(canSubmit(viewer, { ownerID: alice.id, reviewState: null })).toBe(
    false,
  );
  expect(canSubmit(off, { ownerID: alice.id, reviewState: null })).toBe(true);
});
