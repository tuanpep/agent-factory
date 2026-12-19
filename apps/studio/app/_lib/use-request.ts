"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { errorMessage } from "./errors";

export type ResourceState<T> = {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  /** True once a load for this key settled; false before the first load. */
  loaded: boolean;
};

type Listener = () => void;

type Entry = {
  state: ResourceState<unknown>;
  loader: () => Promise<unknown>;
  pending: Promise<void> | undefined;
  stale: boolean;
  settledAt: number;
  eviction: ReturnType<typeof setTimeout> | undefined;
  listeners: Set<Listener>;
};

export type ResourceCache = {
  subscribe(key: string, listener: Listener): () => void;
  snapshot<T>(key: string): ResourceState<T>;
  ensure<T>(key: string, load: () => Promise<T>): Promise<void>;
  reload<T>(key: string, load: () => Promise<T>): Promise<void>;
  invalidate(prefix?: string): void;
  clear(): void;
};

export type ResourceCacheOptions = {
  /** Cached values are stale once they settled this long ago. */
  maxAgeMs?: number;
  /** Empty entries are dropped after this long with no listeners. */
  evictionGraceMs?: number;
  now?: () => number;
};

const DEFAULT_MAX_AGE_MS = 30_000;
const DEFAULT_EVICTION_GRACE_MS = 5_000;

const INITIAL: ResourceState<never> = {
  data: undefined,
  error: undefined,
  loading: true,
  loaded: false,
};

const SEPARATORS = new Set([":", ".", "/", "?"]);

function createEntry(): Entry {
  return {
    state: INITIAL,
    loader: () => Promise.resolve(),
    pending: undefined,
    stale: false,
    settledAt: 0,
    eviction: undefined,
    listeners: new Set(),
  };
}

/** Keys are colon-separated segments; a prefix matches whole segments, never a partial name. */
export function matchesKeyPrefix(key: string, prefix?: string): boolean {
  if (!prefix) return true;
  if (key === prefix) return true;
  if (!key.startsWith(prefix)) return false;
  if (SEPARATORS.has(prefix[prefix.length - 1])) return true;
  return SEPARATORS.has(key[prefix.length]);
}

export function createResourceCache(
  options: ResourceCacheOptions = {},
): ResourceCache {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const evictionGraceMs = options.evictionGraceMs ?? DEFAULT_EVICTION_GRACE_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  let generation = 0;

  function notify(entry: Entry) {
    entry.listeners.forEach((listener) => listener());
  }

  function update(entry: Entry, state: ResourceState<unknown>) {
    entry.state = state;
    notify(entry);
  }

  function expired(entry: Entry): boolean {
    return now() - entry.settledAt >= maxAgeMs;
  }

  function cancelEviction(entry: Entry) {
    if (entry.eviction === undefined) return;
    clearTimeout(entry.eviction);
    entry.eviction = undefined;
  }

  function scheduleEviction(key: string, entry: Entry) {
    cancelEviction(entry);
    const timer = setTimeout(() => {
      if (entries.get(key) === entry && entry.listeners.size === 0) {
        entries.delete(key);
      }
    }, evictionGraceMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    entry.eviction = timer;
  }

  function entryOf(key: string): Entry {
    const existing = entries.get(key);
    if (existing) return existing;
    const entry = createEntry();
    entries.set(key, entry);
    scheduleEviction(key, entry);
    return entry;
  }

  function start(key: string, entry: Entry): Promise<void> {
    const started = generation;
    const result = new Promise<unknown>((resolve) => resolve(entry.loader()));
    const pending = result.then(
      (data) => {
        if (entries.get(key) !== entry || generation !== started) return;
        entry.pending = undefined;
        entry.stale = false;
        entry.settledAt = now();
        update(entry, { data, error: undefined, loading: false, loaded: true });
      },
      (error: unknown) => {
        if (entries.get(key) !== entry || generation !== started) return;
        entry.pending = undefined;
        entry.stale = false;
        entry.settledAt = now();
        update(entry, {
          data: entry.state.data,
          error,
          loading: false,
          loaded: true,
        });
      },
    );
    entry.pending = pending;
    update(entry, { ...entry.state, loading: true, error: undefined });
    return pending;
  }

  function load<T>(
    key: string,
    loader: () => Promise<T>,
    force: boolean,
  ): Promise<void> {
    const entry = entryOf(key);
    entry.loader = loader;
    if (entry.pending) return entry.pending;
    const retryable =
      entry.state.error !== undefined && entry.state.data === undefined;
    const fresh =
      entry.state.loaded && !entry.stale && !retryable && !expired(entry);
    if (fresh && !force) return Promise.resolve();
    return start(key, entry);
  }

  return {
    subscribe(key, listener) {
      const entry = entryOf(key);
      entry.listeners.add(listener);
      cancelEviction(entry);
      if (entry.state.loaded && (entry.stale || expired(entry))) {
        void load(key, entry.loader, false);
      }
      return () => {
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0) scheduleEviction(key, entry);
      };
    },
    snapshot<T>(key: string) {
      return (entries.get(key)?.state ?? INITIAL) as ResourceState<T>;
    },
    ensure(key, loader) {
      return load(key, loader, false);
    },
    reload(key, loader) {
      return load(key, loader, true);
    },
    invalidate(prefix) {
      for (const [key, entry] of [...entries]) {
        if (!matchesKeyPrefix(key, prefix)) continue;
        entry.stale = true;
        if (entry.listeners.size > 0) void load(key, entry.loader, true);
      }
    },
    clear() {
      generation += 1;
      const removed = [...entries.values()];
      entries.clear();
      removed.forEach((entry) => {
        cancelEviction(entry);
        notify(entry);
      });
    },
  };
}

export const resourceCache = createResourceCache();

/** Marks matching cached keys stale and refreshes the ones with mounted subscribers. */
export function invalidate(prefix?: string): void {
  resourceCache.invalidate(prefix);
}

/** Drops every cached value so no user data survives sign-out. */
export function clearClientCache(): void {
  resourceCache.clear();
}

/** Loads a cached resource by stable key, keeping last data visible while refreshing. */
export function useResource<T>(
  key: string,
  load: () => Promise<T>,
): ResourceState<T> & { reload: () => void } {
  const loader = useRef(load);
  const loadLatest = useCallback(() => loader.current(), []);

  useEffect(() => {
    loader.current = load;
  }, [load]);

  const state = useSyncExternalStore(
    useCallback(
      (listener: () => void) => resourceCache.subscribe(key, listener),
      [key],
    ),
    useCallback(() => resourceCache.snapshot<T>(key), [key]),
    () => INITIAL as ResourceState<T>,
  );

  useEffect(() => {
    void resourceCache.ensure(key, loadLatest);
  }, [key, loadLatest]);

  useEffect(() => {
    const onFocus = () => {
      void resourceCache.reload(key, loadLatest);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [key, loadLatest]);

  const reload = useCallback(() => {
    void resourceCache.reload(key, loadLatest);
  }, [key, loadLatest]);

  return { ...state, reload };
}

/** Loads on mount and on `reload`, keeping last data while loading again. `load` must be stable. */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{
    data?: T;
    error?: string;
    loading: boolean;
  }>({ loading: true });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ data, loading: false }),
      (cause: unknown) =>
        live &&
        setState((last) => ({
          data: last.data,
          error: errorMessage(cause),
          loading: false,
        })),
    );
    return () => {
      live = false;
    };
  }, [load, version]);

  const reload = useCallback(() => {
    setState((last) => ({ data: last.data, loading: true }));
    setVersion((last) => last + 1);
  }, []);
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
        setError(errorMessage(cause));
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
