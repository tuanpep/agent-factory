import { expect, it } from "vitest";

import { activeItem, navigationGroups } from "./shell-nav";

function hrefs(role: "admin" | "contributor") {
  return navigationGroups(role).flatMap((group) =>
    group.items.map((item) => item.href),
  );
}

it("groups navigation in overview, build, operate and admin order", () => {
  for (const role of ["contributor", "admin"] as const) {
    const groups = navigationGroups(role);
    expect(groups.map((group) => group.key)).toEqual([
      "overview",
      "build",
      "operate",
      "govern",
    ]);
    expect(groups.map((group) => group.labelKey)).toEqual([
      "overview",
      "build",
      "operate",
      "govern",
    ]);
  }
});

it("shows contributors Runs and the shared destinations", () => {
  expect(hrefs("contributor")).toEqual([
    "/",
    "/agents",
    "/toolboxes",
    "/registry",
    "/knowledge",
    "/audit/runs",
    "/usage",
    "/ceiling",
  ]);
});

it("shows admins exactly the twelve destinations", () => {
  expect(hrefs("admin")).toEqual([
    "/",
    "/agents",
    "/toolboxes",
    "/registry",
    "/knowledge",
    "/audit/runs",
    "/reviews",
    "/usage",
    "/users",
    "/providers",
    "/ceiling",
    "/settings",
  ]);
});

it("adds workspace administration once isolation is on", () => {
  const membership = (id: string, role: "admin" | "builder") => ({
    id,
    slug: id,
    name: id,
    role,
  });
  const shown = (
    user: Parameters<typeof navigationGroups>[0],
    workspaceID?: string,
  ) =>
    navigationGroups(user, workspaceID)
      .flatMap((group) => group.items)
      .map((item) => item.href)
      .filter((href) =>
        ["/members", "/teams", "/workspace-secrets"].includes(href),
      );
  const workspaces = [membership("one", "admin"), membership("two", "builder")];
  const all = ["/members", "/teams", "/workspace-secrets"];

  expect(
    shown({ role: "admin", workspaces, workspacesEnforced: false }),
  ).toEqual([]);
  expect(
    shown({ role: "admin", workspaces, workspacesEnforced: true }),
  ).toEqual(all);
  const member = {
    role: "contributor" as const,
    workspaces,
    workspacesEnforced: true,
  };
  expect(shown(member, "one")).toEqual(all);
  expect(shown(member, "two")).toEqual([]);
});

it("gives every item a distinct icon", () => {
  const items = navigationGroups("admin").flatMap((group) => group.items);
  const icons = items.map((item) => item.icon);
  expect(new Set(icons).size).toBe(icons.length);
});

it.each([
  ["/", "overview"],
  ["/agents/agt_1", "agents"],
  ["/toolboxes/new", "tools"],
  ["/catalog/orders_list", "tools"],
  ["/marketplace", "tools"],
  ["/marketplace/custom", "tools"],
  ["/registry/prm_1", "library"],
  ["/audit/runs", "runs"],
  ["/audit", "settings"],
  ["/audit/auth", "settings"],
  ["/audit/config", "settings"],
  ["/settings", "settings"],
  ["/providers/prv_1", "models"],
  ["/providers/profiles", "models"],
  ["/ceiling/guardrails", "limits"],
  ["/security", undefined],
  ["/tokens/new", undefined],
])("keeps the right destination active on %s", (path, label) => {
  const items = navigationGroups("admin").flatMap((group) => group.items);
  expect(activeItem(path, items)?.label).toBe(label);
});
