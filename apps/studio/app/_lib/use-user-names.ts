import { useCallback, useMemo } from "react";

import { client } from "./client";
import type { Maintainer } from "./maintainers";
import { useResource } from "./use-request";

/**
 * Puts a name to a user id wherever the client may know it: admins can list every account, others only know the
 * maintainers of what they are looking at. An id nobody can name is shown as it is.
 */
export function useUserNames(
  admin: boolean,
  known: readonly Maintainer[] = [],
): (id: string) => string {
  const loadUsers = useCallback(
    () => (admin ? client.user.list() : Promise.resolve([])),
    [admin],
  );
  const users = useResource(admin ? "user.list" : "names.noUsers", loadUsers);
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
