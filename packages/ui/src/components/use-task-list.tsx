"use client";

import { useCallback, useEffect, useState } from "react";

type Versioned = { revision: number };

/**
 * A session's task list, from two sources: `load` reads what is stored, which is the only way to see a person's edit,
 * and `live` is what the followed run last reported. The higher revision wins, so a late answer never goes back.
 * It reads again when `refresh` changes and when the window gets focus.
 */
export function useTaskList<T extends Versioned>({
  sessionID,
  load,
  live,
  refresh,
}: {
  sessionID: string | undefined;
  /** Must keep its identity between renders. */
  load: (sessionID: string) => Promise<T>;
  live?: T;
  refresh?: string | number;
}) {
  const [loaded, setLoaded] = useState<{ sessionID: string; list: T }>();
  const [failed, setFailed] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  const keep = useCallback((id: string, list: T) => {
    setLoaded((previous) =>
      previous?.sessionID === id && previous.list.revision > list.revision
        ? previous
        : { sessionID: id, list },
    );
  }, []);

  useEffect(() => {
    if (!sessionID) return;
    let stale = false;
    const read = async () => {
      try {
        const list = await load(sessionID);
        if (stale) return;
        keep(sessionID, list);
        setFailed(undefined);
      } catch {
        if (!stale) setFailed(sessionID);
      }
    };
    void read();
    window.addEventListener("focus", read);
    return () => {
      stale = true;
      window.removeEventListener("focus", read);
    };
  }, [sessionID, load, refresh, attempt, keep]);

  const stored = loaded?.sessionID === sessionID ? loaded?.list : undefined;
  return {
    list: live && live.revision > (stored?.revision ?? -1) ? live : stored,
    failed: failed !== undefined && failed === sessionID,
    retry: () => setAttempt((value) => value + 1),
    /** Takes a list the server just answered with. */
    replace: (list: T) => {
      if (sessionID) keep(sessionID, list);
    },
  };
}
