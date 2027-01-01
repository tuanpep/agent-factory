import { afterEach, expect, it } from "vitest";
import { inWorkspace, MEMBER } from "@/test/workspace";

import { canMaintainItem } from "./maintainers";
import {
  activeWorkspace,
  canAuthor,
  mayBuild,
  setActiveWorkspace,
  settleWorkspace,
  withWorkspaceQuery,
} from "./workspace-scope";

const user = {
  id: "usr_one",
  email: "alice@example.test",
  name: "Alice",
  role: "admin" as const,
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const one = { id: "wsp_one", slug: "one", name: "One", role: "admin" };
const two = { id: "wsp_two", slug: "two", name: "Two", role: "admin" };

const signIn = (workspaces: unknown[], workspacesEnforced = true) =>
  settleWorkspace({ ...user, ...{ workspaces, workspacesEnforced } });

afterEach(() => window.localStorage.clear());

it("keeps an offered workspace and replaces a stale one", () => {
  setActiveWorkspace("wsp_two");
  signIn([one, two]);
  expect(activeWorkspace()).toBe("wsp_two");
  setActiveWorkspace("wsp_gone");
  signIn([one, two]);
  expect(activeWorkspace()).toBe("wsp_one");
});

it("names no workspace for one membership or while isolation is off", () => {
  setActiveWorkspace("wsp_one");
  signIn([one]);
  expect(activeWorkspace()).toBeUndefined();
  setActiveWorkspace("wsp_one");
  signIn([one, two], false);
  expect(activeWorkspace()).toBeUndefined();
});

it("scopes list and create requests only", () => {
  setActiveWorkspace("wsp_two");
  for (const path of [
    "/api/catalog/tools",
    "/api/agents/import",
    "/api/artifacts",
    "/api/marketplace/github/add",
  ])
    expect(withWorkspaceQuery(path)).toBe(`${path}?workspaceID=wsp_two`);
  expect(withWorkspaceQuery("/api/agents/agt_1")).toBe("/api/agents/agt_1");
});

it("lets builders of the current workspace author only while isolation is on", () => {
  const member = (workspaces: unknown[], workspacesEnforced = true) => ({
    ...user,
    role: "contributor" as const,
    ...{ workspaces, workspacesEnforced },
  });
  const shared = member([
    { ...one, role: "viewer" },
    { ...two, role: "builder" },
  ]);
  expect(canAuthor(user)).toBe(true);
  expect(canAuthor(shared)).toBe(false);
  setActiveWorkspace("wsp_two");
  expect(canAuthor(shared)).toBe(true);
  expect(canAuthor(member([{ ...one, role: "operator" }]))).toBe(true);
  expect(canAuthor(member([{ ...one, role: "builder" }], false))).toBe(false);
});

it("gates maintainer writes by the current workspace role only while isolation is on", () => {
  const maintainers = [{ id: MEMBER.id, name: MEMBER.name }];
  const member = {
    ...MEMBER,
    workspacesEnforced: true,
    workspaces: [
      { ...one, role: "viewer" },
      { ...two, role: "builder" },
    ],
  };
  expect(mayBuild(member)).toBe(false);
  setActiveWorkspace("wsp_two");
  expect(mayBuild(member)).toBe(true);
  for (const role of ["builder", "operator", "admin"] as const)
    expect(canMaintainItem(inWorkspace(MEMBER, role), maintainers)).toBe(true);
  expect(canMaintainItem(inWorkspace(MEMBER, "viewer"), maintainers)).toBe(
    false,
  );
  expect(
    canMaintainItem(inWorkspace(MEMBER, "viewer", false), maintainers),
  ).toBe(true);
  expect(canMaintainItem(inWorkspace(user, "viewer"), maintainers)).toBe(true);
});
