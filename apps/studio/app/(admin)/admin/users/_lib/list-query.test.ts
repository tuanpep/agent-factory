import { expect, it } from "vitest";

import {
  filterUsers,
  parseUserListQuery,
  serializeUserListQuery,
} from "./list-query";

const alice = {
  id: "usr_01900000-0000-7000-8000-000000000002",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor" as const,
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

it("parses and serializes the users search query", () => {
  expect(parseUserListQuery(new URLSearchParams("q=Alice&unknown=1"))).toEqual({
    q: "Alice",
  });
  expect(parseUserListQuery(new URLSearchParams())).toEqual({});
  expect(serializeUserListQuery({ q: "Alice" })).toBe("q=Alice");
  expect(serializeUserListQuery({})).toBe("");
});

it("filters users by name or email without case", () => {
  expect(filterUsers([alice], { q: "ALICE" })).toEqual([alice]);
  expect(filterUsers([alice], { q: "example.test" })).toEqual([alice]);
  expect(filterUsers([alice], { q: "bob" })).toEqual([]);
});
