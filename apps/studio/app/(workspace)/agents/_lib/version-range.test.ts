import type { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  baseForMode,
  formatSelector,
  parseVersionSelector,
  resolveVersionSelector,
  selectorFor,
  versionTargets,
} from "./version-range";

const STAMP = "2026-01-01T00:00:00.000Z";
const ID = "tbx_01900000-0000-7000-8000-000000000005";

function version(
  build: number,
  semver: Toolbox.SemVer,
  overrides: Partial<Toolbox.VersionSummary> = {},
): Toolbox.VersionSummary {
  return {
    id: ID as Toolbox.VersionSummary["id"],
    version: build,
    semver,
    build,
    status: "published",
    hash: "a".repeat(64),
    note: null,
    revertedFrom: null,
    deprecatedAt: null,
    yankedAt: null,
    createdAt: STAMP,
    publishedAt: STAMP,
    ...overrides,
  };
}

const versions = [
  version(1, "1.0.0"),
  version(2, "1.1.0"),
  version(3, "1.0.1"),
  version(4, "2.0.0", { yankedAt: STAMP }),
  version(5, "1.2.0", { yankedAt: STAMP }),
  version(6, "0.4.2"),
  version(7, "0.5.0"),
];

it("parses stored selectors into exact, tilde and caret modes", () => {
  expect(parseVersionSelector("^1.1", versions)).toEqual({
    mode: "caret",
    base: "1.1",
  });
  expect(parseVersionSelector("~1.0", versions)).toEqual({
    mode: "tilde",
    base: "1.0",
  });
  expect(parseVersionSelector("1.0.1", versions)).toEqual({
    mode: "exact",
    base: "1.0.1",
  });
  expect(parseVersionSelector(2, versions)).toEqual({
    mode: "exact",
    base: "1.1.0",
  });
  expect(parseVersionSelector("stable", versions)).toEqual({
    mode: "exact",
    base: "stable",
  });
});

it("formats modes and converts bases cleanly between exact and range modes", () => {
  expect(selectorFor("exact", "1.2.3")).toBe("1.2.3");
  expect(selectorFor("tilde", "1.2")).toBe("~1.2");
  expect(selectorFor("caret", "1.2")).toBe("^1.2");
  expect(baseForMode("tilde", "1.2.3", versions)).toBe("1.2");
  expect(baseForMode("exact", "1.0", versions)).toBe("1.0.1");
  expect(formatSelector(2)).toBe("v2");
  expect(formatSelector("^1.2")).toBe("^1.2");
});

it("offers newest exact versions or major.minor targets and keeps the current value", () => {
  expect(versionTargets("exact", versions)).toEqual([
    "2.0.0",
    "1.2.0",
    "1.1.0",
    "1.0.1",
    "1.0.0",
    "0.5.0",
    "0.4.2",
  ]);
  expect(versionTargets("tilde", versions)).toEqual([
    "2.0",
    "1.2",
    "1.1",
    "1.0",
    "0.5",
    "0.4",
  ]);
  expect(versionTargets("caret", versions, "3.1")).toEqual([
    "3.1",
    "2.0",
    "1.2",
    "1.1",
    "1.0",
    "0.5",
    "0.4",
  ]);
});

it("resolves exact, build, patch and caret selectors, skipping yanked versions for ranges", () => {
  expect(resolveVersionSelector("1.0.0", versions)).toMatchObject({
    semver: "1.0.0",
    build: 1,
  });
  expect(resolveVersionSelector(2, versions)).toMatchObject({
    semver: "1.1.0",
    build: 2,
  });
  expect(resolveVersionSelector("~1.0", versions)).toMatchObject({
    semver: "1.0.1",
    build: 3,
  });
  expect(resolveVersionSelector("^1.0", versions)).toMatchObject({
    semver: "1.1.0",
    build: 2,
  });
  expect(resolveVersionSelector("^2.0", versions)).toBeUndefined();
  expect(resolveVersionSelector("^0.4", versions)).toMatchObject({
    semver: "0.4.2",
  });
  expect(resolveVersionSelector("9.9.9", versions)).toBeUndefined();
});
