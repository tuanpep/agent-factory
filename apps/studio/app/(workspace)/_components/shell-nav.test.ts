import { expect, it } from "vitest";

import { activeItem, navigationGroups } from "./shell-nav";

function hrefs(role: "admin" | "contributor") {
  return navigationGroups(role).flatMap((group) =>
    group.items.map((item) => item.href),
  );
}

it("groups navigation in overview, build and operate order", () => {
  for (const role of ["contributor", "admin"] as const) {
    const groups = navigationGroups(role);
    expect(groups.map((group) => group.key)).toEqual([
      "overview",
      "build",
      "operate",
    ]);
  }
});

it("shows contributors Runs and the shared destinations", () => {
  expect(hrefs("contributor")).toEqual([
    "/",
    "/agents",
    "/promotions",
    "/toolboxes",
    "/registry",
    "/knowledge",
    "/audit/runs",
    "/usage",
  ]);
});

it("shows admins Studio destinations and no Admin pages", () => {
  expect(hrefs("admin")).toEqual([
    "/",
    "/agents",
    "/promotions",
    "/toolboxes",
    "/registry",
    "/knowledge",
    "/audit/runs",
    "/usage",
  ]);
});

it("leaves workspace administration to the Admin area", () => {
  const membership = (id: string, role: "admin" | "builder") => ({
    id,
    slug: id,
    name: id,
    role,
  });
  const workspaces = [membership("one", "admin"), membership("two", "builder")];
  expect(
    navigationGroups({
      role: "contributor",
      workspaces,
      workspacesEnforced: true,
    } as never)
      .flatMap((group) => group.items)
      .map((item) => item.href)
      .filter((href) => href.startsWith("/admin")),
  ).toEqual([]);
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
  ["/security", undefined],
  ["/tokens/new", undefined],
])("keeps the right destination active on %s", (path, label) => {
  const items = navigationGroups("admin").flatMap((group) => group.items);
  expect(activeItem(path, items)?.label).toBe(label);
});
