import type { Auth } from "@xone/contracts/auth";

import { readParam } from "@/app/_lib/list-search";

export type UserListQuery = {
  q?: string;
};

/** Parses the users list search param, ignoring unknown keys. */
export function parseUserListQuery(params: URLSearchParams): UserListQuery {
  const q = readParam(params, "q");
  return q ? { q } : {};
}

export function serializeUserListQuery(query: UserListQuery): string {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set("q", query.q);
  return params.toString();
}

/** Case-insensitive match on name or email. */
export function filterUsers(
  users: readonly Auth.User[],
  query: UserListQuery,
): Auth.User[] {
  const needle = query.q?.trim().toLowerCase() ?? "";
  if (needle === "") return [...users];
  return users.filter(
    (user) =>
      user.name.toLowerCase().includes(needle) ||
      user.email.toLowerCase().includes(needle),
  );
}
