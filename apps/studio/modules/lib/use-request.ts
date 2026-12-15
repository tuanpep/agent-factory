"use client";

import { useCallback, useEffect, useState } from "react";

const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

/** Loads on mount and on `reload`. `load` must be stable (wrap it in `useCallback`). */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    load()
      .then((data) => live && setState({ data }))
      .catch(
        (cause: unknown) =>
          live &&
          setState((last) => ({ data: last.data, error: message(cause) })),
      );
    return () => {
      live = false;
    };
  }, [load, version]);

  const reload = useCallback(() => setVersion((last) => last + 1), []);
  return { ...state, reload };
}

/** Runs a change and keeps why it failed. Resolves to undefined on failure. */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  const run = useCallback(<T>(action: () => Promise<T>) => {
    setPending(true);
    setError(undefined);
    return action()
      .then((value) => ({ value }))
      .catch((cause: unknown) => {
        setError(message(cause));
        return undefined;
      })
      .finally(() => setPending(false));
  }, []);

  return { pending, error, run };
}
