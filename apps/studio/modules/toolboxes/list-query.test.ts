import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  activeFilterCount,
  filterToolboxes,
  NONE_OWNER,
  parseToolboxListQuery,
  toToolboxListSearch,
} from "./list-query";

const STAMP = "2026-01-01T00:00:00.000Z";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000001";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000002";

function summary(
  id: string,
  name: string,
  overrides: Partial<Toolbox.Summary> = {},
): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id,
    name,
    description: "",
    category: "common",
    prefix: name,
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: ALICE_ID,
    ownerName: "Alice",
    reviewState: null,
    updatedAt: STAMP,
    ...overrides,
  });
}

const items = [
  summary("tbx_01900000-0000-7000-8000-000000000001", "orders", {
    description: "Read orders.",
    prefix: "orders",
    category: "sales",
    reviewState: "pending",
    ownerName: "Alice",
  }),
  summary("tbx_01900000-0000-7000-8000-000000000002", "files", {
    prefix: "files",
    category: "files",
    publishedVersion: null,
    enabled: false,
    ownerID: BOB_ID,
    ownerName: "Bob",
    reviewState: "rejected",
  }),
  summary("tbx_01900000-0000-7000-8000-000000000003", "legacy", {
    prefix: "legacy",
    category: "common",
    ownerID: null,
    ownerName: null,
    reviewState: "approved",
  }),
];

it("parses known params, strips unknown keys and applies safe defaults", () => {
  const params = new URLSearchParams(
    `q=orders&owner=${BOB_ID}&published=unpublished&review=rejected&enabled=disabled&unknown=1`,
  );
  const query = parseToolboxListQuery(params);
  expect(query).toEqual({
    q: "orders",
    owner: BOB_ID,
    published: "unpublished",
    review: "rejected",
    enabled: "disabled",
  });
  expect(toToolboxListSearch(query)).toBe(
    `q=orders&owner=${BOB_ID}&published=unpublished&review=rejected&enabled=disabled`,
  );
  expect(
    parseToolboxListQuery(
      new URLSearchParams("published=maybe&review=bad&enabled=yes"),
    ),
  ).toEqual({
    q: "",
    owner: undefined,
    published: undefined,
    review: undefined,
    enabled: undefined,
  });
  expect(parseToolboxListQuery(new URLSearchParams("q=&owner="))).toEqual({
    q: "",
    owner: undefined,
    published: undefined,
    review: undefined,
    enabled: undefined,
  });
});

it("serializes an empty query to an empty string and counts active filters", () => {
  const empty = parseToolboxListQuery(new URLSearchParams());
  expect(toToolboxListSearch(empty)).toBe("");
  expect(activeFilterCount(empty)).toBe(0);
  const active = parseToolboxListQuery(
    new URLSearchParams("q=a&published=published&enabled=enabled"),
  );
  expect(activeFilterCount(active)).toBe(3);
});

it("filters by search, owner, publication, review state and enabled", () => {
  const empty = parseToolboxListQuery(new URLSearchParams());
  expect(filterToolboxes(items, empty).map((item) => item.name)).toEqual([
    "orders",
    "files",
    "legacy",
  ]);
  expect(
    filterToolboxes(
      items,
      parseToolboxListQuery(new URLSearchParams("q=SALES")),
    ).map((item) => item.name),
  ).toEqual(["orders"]);
  expect(
    filterToolboxes(
      items,
      parseToolboxListQuery(new URLSearchParams("q=bob")),
    ).map((item) => item.name),
  ).toEqual(["files"]);
  expect(
    filterToolboxes(items, { ...empty, owner: NONE_OWNER }).map(
      (item) => item.name,
    ),
  ).toEqual(["legacy"]);
  expect(
    filterToolboxes(items, { ...empty, published: "unpublished" }).map(
      (item) => item.name,
    ),
  ).toEqual(["files"]);
  expect(
    filterToolboxes(items, { ...empty, published: "published" }).map(
      (item) => item.name,
    ),
  ).toEqual(["orders", "legacy"]);
  expect(
    filterToolboxes(items, { ...empty, review: "none" }).map(
      (item) => item.name,
    ),
  ).toEqual([]);
  expect(
    filterToolboxes(items, { ...empty, review: "pending" }).map(
      (item) => item.name,
    ),
  ).toEqual(["orders"]);
  expect(filterToolboxes(items, { ...empty, review: "none" }).length).toBe(0);
  expect(
    filterToolboxes(
      [
        ...items,
        summary("tbx_01900000-0000-7000-8000-000000000004", "draft", {
          reviewState: null,
        }),
      ],
      { ...empty, review: "none" },
    ).map((item) => item.name),
  ).toEqual(["draft"]);
  expect(
    filterToolboxes(items, { ...empty, enabled: "disabled" }).map(
      (item) => item.name,
    ),
  ).toEqual(["files"]);
  expect(
    filterToolboxes(items, { ...empty, enabled: "enabled" }).map(
      (item) => item.name,
    ),
  ).toEqual(["orders", "legacy"]);
});
