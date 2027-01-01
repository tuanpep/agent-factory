import { expect, it } from "vitest";

import { adminNavigation } from "./admin-nav";

it("shows an install admin the company controls", () => {
  expect(
    adminNavigation({ role: "admin" }).flatMap((group) =>
      group.items.map((item) => item.href),
    ),
  ).toEqual([
    "/admin/approvals",
    "/admin/users",
    "/admin/directory",
    "/admin/providers",
    "/admin/agents",
    "/admin/ceiling",
    "/admin/tiers",
    "/admin/retention",
    "/admin/spend",
    "/admin/portfolio",
    "/admin/external-agents",
    "/admin/settings",
    "/admin/audit",
  ]);
});

it("shows a non-admin approver only the approval queue", () => {
  expect(
    adminNavigation({ role: "contributor", approver: true }).flatMap((group) =>
      group.items.map((item) => item.href),
    ),
  ).toEqual(["/admin/approvals"]);
});

it("shows a workspace admin only members, teams and secrets", () => {
  expect(
    adminNavigation({
      role: "contributor",
      workspacesEnforced: true,
      workspaces: [{ id: "wsp_one", slug: "one", name: "One", role: "admin" }],
    }).flatMap((group) => group.items.map((item) => item.href)),
  ).toEqual(["/admin/members", "/admin/teams", "/admin/workspace-secrets"]);
});

it("shows a builder no Admin menu", () => {
  expect(adminNavigation({ role: "contributor" })).toEqual([]);
});
