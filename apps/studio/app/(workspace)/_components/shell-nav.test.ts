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
    "/members",
    "/teams",
    "/workspace-secrets",
  ]);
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
