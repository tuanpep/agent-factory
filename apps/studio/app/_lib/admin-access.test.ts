import { expect, it } from "vitest";

import { adminHome, mayOpenAdminPath, mayUseAdmin } from "./admin-access";

const builder = {
  role: "contributor" as const,
  workspacesEnforced: true,
  workspaces: [
    { id: "wsp_one", slug: "one", name: "One", role: "builder" as const },
  ],
};

const workspaceAdmin = {
  role: "contributor" as const,
  workspacesEnforced: true,
  workspaces: [
    { id: "wsp_one", slug: "one", name: "One", role: "admin" as const },
  ],
};

it("lets an install admin open every Admin address", () => {
  const admin = { role: "admin" as const };
  expect(mayUseAdmin(admin)).toBe(true);
  expect(mayOpenAdminPath(admin, "/admin/users")).toBe(true);
  expect(adminHome(admin)).toBe("/admin/users");
});

it("lets a workspace admin open only the parts they manage", () => {
  expect(mayUseAdmin(workspaceAdmin)).toBe(true);
  expect(mayOpenAdminPath(workspaceAdmin, "/admin/members")).toBe(true);
  expect(mayOpenAdminPath(workspaceAdmin, "/admin/users")).toBe(false);
  expect(adminHome(workspaceAdmin)).toBe("/admin/members");
});

it("keeps a builder out of Admin", () => {
  expect(mayUseAdmin(builder)).toBe(false);
  expect(mayOpenAdminPath(builder, "/admin")).toBe(false);
});

it("lets a non-admin approver open only the approval queue", () => {
  const approver = { role: "contributor" as const, approver: true };
  expect(mayUseAdmin(approver)).toBe(true);
  expect(mayOpenAdminPath(approver, "/admin")).toBe(true);
  expect(mayOpenAdminPath(approver, "/admin/approvals")).toBe(true);
  expect(mayOpenAdminPath(approver, "/admin/users")).toBe(false);
  expect(adminHome(approver)).toBe("/admin/approvals");
});
