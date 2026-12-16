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

  const runDetailed = useCallback(
    async <T>(
      action: () => Promise<T>,
    ): Promise<{ value: T } | { failure: unknown }> => {
      setPending(true);
      setError(undefined);
      try {
        return { value: await action() };
      } catch (cause) {
        setError(message(cause));
        return { failure: cause };
      } finally {
        setPending(false);
      }
    },
    [],
  );

  const run = useCallback(
    async <T>(action: () => Promise<T>) => {
      const result = await runDetailed(action);
      return "value" in result ? result : undefined;
    },
    [runDetailed],
  );

  return { pending, error, run, runDetailed };
}
