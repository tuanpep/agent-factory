import type { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import { primaryAction, statusParts } from "./workbench";

const admin = { id: "usr_admin", role: "admin" } as const;
const owner = { id: "usr_owner", role: "contributor" } as const;
const other = { id: "usr_other", role: "contributor" } as const;

function detail(overrides: Partial<Toolbox.Detail> = {}) {
  return {
    ownerID: owner.id,
    draftHash: "a",
    publishedHash: "b",
    publishedVersion: 2,
    reviewState: null,
    review: null,
    ...overrides,
  } as Toolbox.Detail;
}

const next = (
  user: typeof admin | typeof owner,
  value: Toolbox.Detail | undefined,
  state: { dirty?: boolean; canManage?: boolean } = {},
) =>
  primaryAction({
    user,
    detail: value,
    dirty: state.dirty ?? false,
    canManage: state.canManage ?? true,
  });

it("saves first: a new or edited draft has nothing else to do", () => {
  expect(next(owner, undefined)).toBe("save");
  expect(next(owner, detail(), { dirty: true })).toBe("save");
});

it("publishes directly only for an admin's own or unowned toolbox", () => {
  expect(next(admin, detail({ ownerID: admin.id }))).toBe("publish");
  expect(next(admin, detail({ ownerID: null }))).toBe("publish");
  expect(next(admin, detail())).toBeUndefined();
  expect(statusParts(admin, detail())).toEqual(["different", "ownerOnly"]);
});

it("sends the owner to review and the admin to the decision", () => {
  expect(next(owner, detail())).toBe("submit");
  expect(statusParts(owner, detail())).toEqual(["different", "needsApproval"]);
  const pending = detail({
    reviewState: "pending",
    review: { state: "pending" } as Toolbox.Detail["review"],
  });
  expect(next(owner, pending)).toBeUndefined();
  expect(next(admin, pending)).toBe("review");
  expect(statusParts(owner, pending)).toEqual(["different", "pending"]);
});

it("offers nothing when the draft is what is published", () => {
  const same = detail({ publishedHash: "a" });
  expect(next(owner, same)).toBeUndefined();
  expect(statusParts(owner, same)).toEqual(["matches"]);
});

it("treats a toolbox that was never published as waiting for its first release", () => {
  const unpublished = detail({ publishedHash: null, publishedVersion: null });
  expect(next(owner, unpublished)).toBe("submit");
  expect(statusParts(other, detail({ ownerID: null }))).toEqual([
    "different",
    "adminOnly",
  ]);
  expect(statusParts(owner, unpublished)).toEqual([
    "unpublished",
    "needsApproval",
  ]);
});
