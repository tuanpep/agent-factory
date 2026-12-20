import { Registry } from "@xone/contracts/registry";
import { Settings } from "@xone/contracts/settings";
import { expect, it } from "vitest";

import {
  autoPromoteOff,
  buildDeprecateInput,
  buildPromoteInput,
  comparisonPair,
  defaultTargetVersion,
  hasUnpublishedChanges,
  labelEntries,
  labelImpact,
  labelsOf,
  parseLabelName,
  rollbackTargets,
} from "./labels";

const STAMP = "2026-01-15T10:30:00.000Z";

function item(
  kind: "policy" | "skill" | "prompt" | "mcp",
  labels?: Record<string, number>,
): Registry.Item {
  if (kind === "mcp") {
    return Registry.Item.parse({
      id: "mcp_01900000-0000-7000-8000-000000000010",
      kind: "mcp",
      name: "github",
      createdAt: STAMP,
      updatedAt: STAMP,
      spec: {
        prefix: "gh",
        transport: {
          type: "http",
          url: "https://mcp.example.test/rpc",
          headers: {},
        },
      },
    });
  }
  if (kind === "skill") {
    return Registry.Item.parse({
      id: "skl_01900000-0000-7000-8000-000000000011",
      kind: "skill",
      name: "travel",
      createdAt: STAMP,
      updatedAt: STAMP,
      labels,
      spec: { body: "Read this.", files: [] },
    });
  }
  if (kind === "prompt") {
    return Registry.Item.parse({
      id: "prm_01900000-0000-7000-8000-000000000012",
      kind: "prompt",
      name: "voice",
      createdAt: STAMP,
      updatedAt: STAMP,
      labels,
      spec: { body: "One." },
    });
  }
  return Registry.Item.parse({
    id: "pol_01900000-0000-7000-8000-000000000013",
    kind: "policy",
    name: "safety",
    createdAt: STAMP,
    updatedAt: STAMP,
    labels,
    spec: { rules: {}, noRemember: [] },
  });
}

const settings = (autoPromote: boolean): Settings.Info =>
  Settings.Info.parse({ registry: { allowEnv: [], autoPromote } });

it("orders labels with production first, custom labels next and latest last", () => {
  expect(
    labelEntries({ latest: 3, staging: 2, production: 1, canary: 2 }),
  ).toEqual([
    { label: "production", version: 1, reserved: false },
    { label: "canary", version: 2, reserved: false },
    { label: "staging", version: 2, reserved: false },
    { label: "latest", version: 3, reserved: true },
  ]);
});

it("treats MCP items as having no labels and only flags unpublished changes when autoPromote is off", () => {
  expect(labelsOf(item("mcp"))).toEqual({});
  expect(labelsOf(item("prompt", { latest: 2 }))).toEqual({ latest: 2 });
  expect(autoPromoteOff(settings(true))).toBe(false);
  expect(autoPromoteOff(settings(false))).toBe(true);
  expect(autoPromoteOff(undefined)).toBe(false);
  expect(hasUnpublishedChanges(item("mcp"))).toBe(false);
  expect(hasUnpublishedChanges(item("prompt"))).toBe(true);
  expect(hasUnpublishedChanges(item("prompt", { latest: 2 }))).toBe(true);
  expect(
    hasUnpublishedChanges(item("prompt", { latest: 2, production: 1 })),
  ).toBe(true);
  expect(
    hasUnpublishedChanges(item("prompt", { latest: 2, production: 2 })),
  ).toBe(false);
});

it("splits agents into followers of the label, unaffected pins and other labels", () => {
  const usage = {
    agents: [
      {
        id: "agt_01900000-0000-7000-8000-000000000020",
        name: "follower",
        ref: { label: "production" },
        resolvedVersion: 2,
        versionsBehind: 0,
      },
      {
        id: "agt_01900000-0000-7000-8000-000000000021",
        name: "pinned",
        ref: { version: 1 },
        resolvedVersion: 1,
        versionsBehind: 1,
      },
      {
        id: "agt_01900000-0000-7000-8000-000000000022",
        name: "staging-follower",
        ref: { label: "staging" },
        resolvedVersion: 1,
        versionsBehind: 1,
      },
    ],
    ceiling: false,
  } satisfies Registry.Usage;

  expect(labelImpact(usage, "production").followers.map((e) => e.name)).toEqual(
    ["follower"],
  );
  expect(labelImpact(usage, "production").pins.map((e) => e.name)).toEqual([
    "pinned",
  ]);
  expect(
    labelImpact(usage, "production").otherLabels.map((e) => e.name),
  ).toEqual(["staging-follower"]);
  expect(labelImpact(undefined, "production")).toEqual({
    followers: [],
    pins: [],
    otherLabels: [],
  });
});

it("chooses comparison pairs and dialog defaults for promote, rollback and add", () => {
  const versions = [{ version: 1 }, { version: 2 }, { version: 3 }];
  expect(comparisonPair(2, 1, versions)).toEqual({ from: 2, to: 1 });
  expect(comparisonPair(2, 2, versions)).toBeUndefined();
  expect(comparisonPair(undefined, 3, versions)).toEqual({ from: 2, to: 3 });
  expect(comparisonPair(undefined, 1, versions)).toBeUndefined();
  expect(defaultTargetVersion("promote", versions, 1)).toBe(3);
  expect(defaultTargetVersion("promote", versions, 3)).toBe(3);
  expect(defaultTargetVersion("add", versions, undefined)).toBe(3);
  expect(defaultTargetVersion("rollback", versions, 3)).toBe(2);
  expect(defaultTargetVersion("rollback", [], 3)).toBeUndefined();
  expect(rollbackTargets(versions, 3)).toEqual([
    { version: 1 },
    { version: 2 },
  ]);
  expect(rollbackTargets(versions, 1)).toEqual([]);
});

it("validates label names and builds promote and deprecate bodies through the contracts", () => {
  expect(parseLabelName(" staging ")).toEqual({ label: "staging" });
  expect(parseLabelName("")).toEqual({ error: "required" });
  expect(parseLabelName("latest")).toEqual({ error: "reserved" });
  expect(parseLabelName("Bad Label")).toEqual({ error: "invalid" });
  expect(
    buildPromoteInput({ version: 2, expectedVersion: 1, reason: "  Ship  " }),
  ).toEqual({
    input: { version: 2, expectedVersion: 1, reason: "Ship" },
  });
  expect(buildPromoteInput({ version: 1, reason: "   " })).toEqual({
    input: { version: 1 },
  });
  expect(
    buildPromoteInput({ version: 1, reason: "x".repeat(501) }),
  ).toHaveProperty("issues.reason");
  expect(buildDeprecateInput("  Replaced  ")).toEqual({
    input: { reason: "Replaced" },
  });
  expect(buildDeprecateInput("")).toEqual({ input: {} });
});
