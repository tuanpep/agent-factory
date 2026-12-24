import { useCallback, useMemo } from "react";

import { optionalClient } from "./client";
import type { Maintainer } from "./maintainers";
import { useResource } from "./use-request";

/**
 * Puts a name to a user id wherever the client may know it: admins can list every account, others only know the
 * maintainers of what they are looking at. An id nobody can name is shown as it is. Listing accounts needs a recent
 * sign-in, which is not worth asking for just to name an author.
 */
export function useUserNames(
  admin: boolean,
  known: readonly Maintainer[] = [],
): (id: string) => string {
  const loadUsers = useCallback(
    () =>
      admin ? optionalClient.user.list().catch(() => []) : Promise.resolve([]),
    [admin],
  );
  // Not the `user.list` key: an empty answer here must not stand in for the Users page.
  const users = useResource(admin ? "names.users" : "names.none", loadUsers);
  const names = useMemo(
    () =>
      new Map(
        [...known, ...(users.data ?? [])].map((entry) => [
          entry.id,
          entry.name,
        ]),
      ),
    [known, users.data],
  );
  return useCallback((id: string) => names.get(id) ?? id, [names]);
}
