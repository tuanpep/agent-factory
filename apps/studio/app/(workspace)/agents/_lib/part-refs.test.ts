import type { AgentSpec } from "@xone/contracts/agent-spec";
import { Registry } from "@xone/contracts/registry";
import { afterEach, expect, it, vi } from "vitest";

import {
  availableVersion,
  defaultPolicyPin,
  fetchPartDiff,
  fetchPartVersions,
  isPinned,
  labelOf,
  labelRef,
  partID,
  partRefStatus,
  pinAllRefs,
  replaceRefAt,
  resolvedVersion,
  versionRef,
} from "./part-refs";

const ITEM_ID = "skl_01900000-0000-7000-8000-000000000010";
const STAMP = "2026-01-01T00:00:00.000Z";

function item(labels: Record<string, number>): Registry.Item {
  return Registry.Item.parse({
    id: ITEM_ID,
    kind: "skill",
    name: "Search",
    description: "",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    labels,
    spec: { body: "Search.", files: [] },
  });
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("classifies bare, labelled and pinned refs and resolves versions from labels", () => {
  const detail = item({ production: 3, latest: 4, staging: 2 });
  expect(partID(ITEM_ID)).toBe(ITEM_ID);
  expect(partID({ skill: ITEM_ID, version: 2 })).toBe(ITEM_ID);
  expect(
    partID({
      prompt: "prm_01900000-0000-7000-8000-000000000011",
      label: "staging",
    }),
  ).toBe("prm_01900000-0000-7000-8000-000000000011");
  expect(
    partID({ policy: "pol_01900000-0000-7000-8000-000000000012", version: 1 }),
  ).toBe("pol_01900000-0000-7000-8000-000000000012");

  expect(isPinned(ITEM_ID)).toBe(false);
  expect(isPinned({ skill: ITEM_ID, label: "staging" })).toBe(false);
  expect(isPinned({ skill: ITEM_ID, version: 2 })).toBe(true);
  expect(labelOf(ITEM_ID)).toBe("production");
  expect(labelOf({ skill: ITEM_ID, label: "staging" })).toBe("staging");
  expect(labelOf({ skill: ITEM_ID, version: 2 })).toBeUndefined();

  expect(resolvedVersion(ITEM_ID, detail)).toBe(3);
  expect(resolvedVersion({ skill: ITEM_ID, label: "staging" }, detail)).toBe(2);
  expect(resolvedVersion({ skill: ITEM_ID, version: 1 }, detail)).toBe(1);
  expect(
    resolvedVersion({ skill: ITEM_ID, label: "missing" }, detail),
  ).toBeNull();

  expect(availableVersion(ITEM_ID, detail)).toBeUndefined();
  expect(availableVersion({ skill: ITEM_ID, version: 1 }, detail)).toBe(3);
  expect(
    availableVersion({ skill: ITEM_ID, version: 3 }, detail),
  ).toBeUndefined();
  expect(
    availableVersion({ skill: ITEM_ID, version: 5 }, detail),
  ).toBeUndefined();

  expect(partRefStatus(ITEM_ID, detail)).toEqual({
    mode: "label",
    label: "production",
    resolved: 3,
    known: true,
  });
  expect(partRefStatus({ skill: ITEM_ID, version: 1 }, detail)).toEqual({
    mode: "pin",
    version: 1,
    available: 3,
  });
  expect(partRefStatus(ITEM_ID, undefined)).toEqual({
    mode: "label",
    label: "production",
    resolved: null,
    known: false,
  });
});

it("builds label and version refs and finds the newest policy pin", () => {
  expect(labelRef("prompt", ITEM_ID)).toBe(ITEM_ID);
  expect(labelRef("skill", ITEM_ID, "staging")).toEqual({
    skill: ITEM_ID,
    label: "staging",
  });
  expect(versionRef("policy", ITEM_ID, 2)).toEqual({
    policy: ITEM_ID,
    version: 2,
  });
  expect(defaultPolicyPin(item({ production: 3, latest: 4 }))).toBe(3);
  expect(defaultPolicyPin(item({ latest: 4 }))).toBe(4);
  expect(defaultPolicyPin(undefined)).toBeUndefined();
});

it("replaces and pins refs in place", () => {
  const refs: AgentSpec.PartRef[] = [
    ITEM_ID,
    { prompt: "prm_01900000-0000-7000-8000-000000000011", label: "staging" },
  ];
  expect(replaceRefAt(refs, 0, { skill: ITEM_ID, version: 2 })).toEqual([
    { skill: ITEM_ID, version: 2 },
    refs[1],
  ]);
  expect(
    pinAllRefs(
      [ITEM_ID, { skill: ITEM_ID, label: "production" }],
      ITEM_ID,
      4,
      "skill",
    ),
  ).toEqual([
    { skill: ITEM_ID, version: 4 },
    { skill: ITEM_ID, version: 4 },
  ]);
});

it("fetches versions and diffs from the registry routes", async () => {
  const versions = [
    {
      itemID: ITEM_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "Initial",
      author: "alice",
      createdAt: STAMP,
    },
  ];
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json(versions))
    .mockResolvedValueOnce(
      json({
        fields: [
          { path: "body", before: "Old", after: "New" },
          { path: "meta", after: "Added" },
        ],
        files: [],
      }),
    );
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchPartVersions(ITEM_ID)).resolves.toEqual(versions);
  expect(fetchMock).toHaveBeenCalledWith(`/api/registry/${ITEM_ID}/versions`);

  const diff = await fetchPartDiff(ITEM_ID, 1, 2);
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/registry/${ITEM_ID}/versions/1/diff/2`,
  );
  expect(diff.fields).toStrictEqual([
    { path: "body", before: "Old", after: "New" },
    { path: "meta", before: undefined, after: "Added" },
  ]);
});
