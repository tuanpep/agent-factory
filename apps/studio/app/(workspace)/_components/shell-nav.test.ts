import { expect, it } from "vitest";

import { navigationGroups } from "./shell-nav";

function hrefs(role: "admin" | "contributor") {
  return navigationGroups(role).flatMap((group) =>
    group.items.map((item) => item.href),
  );
}

it("groups navigation in overview, build, operate, admin and account order", () => {
  for (const role of ["contributor", "admin"] as const) {
    const groups = navigationGroups(role);
    expect(groups.map((group) => group.key)).toEqual([
      "overview",
      "build",
      "operate",
      "govern",
      "account",
    ]);
    expect(groups.map((group) => group.labelKey)).toEqual([
      "overview",
      "build",
      "operate",
      "govern",
      "account",
    ]);
  }
});

it("shows shared and view-only links to contributors", () => {
  const groups = navigationGroups("contributor");
  expect(hrefs("contributor")).toEqual([
    "/",
    "/agents",
    "/toolboxes",
    "/catalog",
    "/registry",
    "/knowledge",
    "/usage",
    "/ceiling",
    "/security",
    "/secrets",
    "/connections",
    "/sessions",
    "/tokens",
  ]);
  expect(groups.find((group) => group.key === "govern")?.items).toHaveLength(1);
});

it("shows admin-only operate and govern links to admins", () => {
  expect(hrefs("admin")).toEqual([
    "/",
    "/agents",
    "/toolboxes",
    "/catalog",
    "/registry",
    "/knowledge",
    "/audit/runs",
    "/usage",
    "/reviews",
    "/providers",
    "/ceiling",
    "/users",
    "/settings",
    "/security",
    "/secrets",
    "/connections",
    "/sessions",
    "/tokens",
  ]);
});

it("gives every item a distinct icon, including catalog and registry", () => {
  const items = navigationGroups("admin").flatMap((group) => group.items);
  const icons = items.map((item) => item.icon);
  expect(new Set(icons).size).toBe(icons.length);
  const catalog = items.find((item) => item.href === "/catalog");
  const registry = items.find((item) => item.href === "/registry");
  expect(catalog?.icon).toBeDefined();
  expect(registry?.icon).toBeDefined();
  expect(catalog?.icon).not.toBe(registry?.icon);
});
