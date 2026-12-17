import { expect, it } from "vitest";

import { navigationGroups } from "./shell-nav";

it("groups navigation for contributors without admin links", () => {
  const groups = navigationGroups("contributor");
  expect(groups.map((group) => group.key)).toEqual([
    "overview",
    "build",
    "govern",
    "account",
  ]);
  expect(
    groups.flatMap((group) => group.items.map((item) => item.href)),
  ).toEqual([
    "/",
    "/agents",
    "/toolboxes",
    "/registry",
    "/catalog",
    "/ceiling",
    "/secrets",
  ]);
});

it("adds admin governance links in order", () => {
  const groups = navigationGroups("admin");
  const govern = groups.find((group) => group.key === "govern");
  expect(govern?.items.map((item) => item.href)).toEqual([
    "/ceiling",
    "/providers",
    "/reviews",
    "/users",
    "/audit",
  ]);
});

it("gives every navigation item a distinct icon", () => {
  const icons = navigationGroups("admin").flatMap((group) =>
    group.items.map((item) => item.icon),
  );
  expect(new Set(icons).size).toBe(icons.length);
});
