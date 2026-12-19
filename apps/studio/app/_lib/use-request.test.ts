import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import {
  clearClientCache,
  createResourceCache,
  invalidate,
  matchesKeyPrefix,
  useAction,
  useLoad,
  useResource,
} from "./use-request";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => clearClientCache());

it("deduplicates concurrent loads with the same key", async () => {
  const cache = createResourceCache();
  const first = deferred<string>();
  let calls = 0;
  const load = () => {
    calls += 1;
    return first.promise;
  };
  expect(cache.snapshot<string>("agents:list").loading).toBe(true);

  const one = cache.ensure("agents:list", load);
  const two = cache.ensure("agents:list", load);
  expect(calls).toBe(1);
  expect(cache.snapshot<string>("agents:list")).toMatchObject({
    data: undefined,
    loading: true,
    loaded: false,
  });

  first.resolve("ready");
  await Promise.all([one, two]);
  expect(cache.snapshot<string>("agents:list")).toEqual({
    data: "ready",
    error: undefined,
    loading: false,
    loaded: true,
  });

  await cache.ensure("agents:list", load);
  expect(calls).toBe(1);
});

it("keeps last data while reloading and keeps it after a failed refresh", async () => {
  const cache = createResourceCache();
  let step = 0;
  const second = deferred<string>();
  const load = () => {
    step += 1;
    return step === 1 ? Promise.resolve("first") : second.promise;
  };

  await cache.ensure("agent:one", load);
  const reloading = cache.reload("agent:one", load);
  expect(cache.snapshot<string>("agent:one")).toMatchObject({
    data: "first",
    loading: true,
    error: undefined,
    loaded: true,
  });

  second.reject(new Error("offline"));
  await reloading;
  const state = cache.snapshot<string>("agent:one");
  expect(state).toMatchObject({ data: "first", loading: false, loaded: true });
  expect(state.error).toBeInstanceOf(Error);
  expect((state.error as Error).message).toBe("offline");
});

it("reports a first-load failure and retries on the next ensure", async () => {
  const cache = createResourceCache();
  await cache.ensure("tools:list", () => Promise.reject(new Error("boom")));
  const failed = cache.snapshot("tools:list");
  expect(failed).toMatchObject({
    data: undefined,
    loading: false,
    loaded: true,
  });
  expect((failed.error as Error).message).toBe("boom");

  await cache.ensure("tools:list", () => Promise.resolve(["t"]));
  expect(cache.snapshot<string[]>("tools:list")).toEqual({
    data: ["t"],
    error: undefined,
    loading: false,
    loaded: true,
  });
});

it("matches whole key segments for invalidation prefixes", () => {
  expect(matchesKeyPrefix("agent:one", "agent")).toBe(true);
  expect(matchesKeyPrefix("agent:one:detail", "agent:one")).toBe(true);
  expect(matchesKeyPrefix("agent:one", "agent:one")).toBe(true);
  expect(matchesKeyPrefix("agents:specs", "agent")).toBe(false);
  expect(matchesKeyPrefix("anything", undefined)).toBe(true);
  expect(matchesKeyPrefix("anything", "")).toBe(true);
  expect(matchesKeyPrefix("agent:one", "agent:")).toBe(true);
});

it("invalidates matching keys and refreshes mounted subscribers only", async () => {
  const cache = createResourceCache();
  const calls = new Map<string, number>();
  const loadFor = (key: string) => () => {
    const next = (calls.get(key) ?? 0) + 1;
    calls.set(key, next);
    return Promise.resolve(`${key}#${next}`);
  };
  const keys = ["agents:specs", "agent:one", "agent:two"];
  for (const key of keys) await cache.ensure(key, loadFor(key));

  const seen: string[] = [];
  const unsubscribe = cache.subscribe("agent:one", () => {
    seen.push(cache.snapshot<string>("agent:one").data ?? "");
  });

  cache.invalidate("agent");
  await flush();
  await flush();

  expect(calls.get("agent:one")).toBe(2);
  expect(cache.snapshot<string>("agent:one").data).toBe("agent:one#2");
  expect(seen).toContain("agent:one#1");
  expect(seen.at(-1)).toBe("agent:one#2");
  expect(calls.get("agents:specs")).toBe(1);
  expect(cache.snapshot<string>("agents:specs").data).toBe("agents:specs#1");
  expect(calls.get("agent:two")).toBe(1);

  await cache.ensure("agent:two", loadFor("agent:two"));
  expect(calls.get("agent:two")).toBe(2);
  expect(cache.snapshot<string>("agent:two").data).toBe("agent:two#2");

  unsubscribe();
  cache.invalidate("agent:one");
  await flush();
  expect(calls.get("agent:one")).toBe(2);
});

it("clears cached data and ignores responses that finish after clearing", async () => {
  const cache = createResourceCache();
  await cache.ensure("secrets:list", () => Promise.resolve(["SECRET_NAME"]));
  expect(cache.snapshot<string[]>("secrets:list").data).toEqual([
    "SECRET_NAME",
  ]);

  let notified = 0;
  cache.subscribe("agent:late", () => {
    notified += 1;
  });
  const late = deferred<string>();
  const pending = cache.ensure("agent:late", () => late.promise);
  const beforeClear = notified;

  cache.clear();
  expect(notified).toBeGreaterThan(beforeClear);
  expect(cache.snapshot<string>("secrets:list")).toMatchObject({
    data: undefined,
    loading: true,
    loaded: false,
  });

  late.resolve("old data");
  await pending;
  expect(cache.snapshot<string>("agent:late").data).toBeUndefined();
  expect(cache.snapshot<string>("agent:late").loaded).toBe(false);
});

it("loads a resource in a hook, keeps data while refreshing and refreshes on invalidate", async () => {
  let version = 0;
  let release: (() => void) | undefined;
  const load = () => {
    version += 1;
    const current = version;
    return new Promise<string>((resolve) => {
      if (current === 1) resolve(`v${current}`);
      else {
        release = () => resolve(`v${current}`);
      }
    });
  };

  const { result } = renderHook(() => useResource("hook:agents", load));
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.data).toBe("v1"));
  expect(result.current.loading).toBe(false);

  act(() => {
    invalidate("hook");
  });
  expect(result.current.loading).toBe(true);
  expect(result.current.data).toBe("v1");

  await act(async () => {
    release?.();
    await flush();
  });
  await waitFor(() => expect(result.current.data).toBe("v2"));
  expect(result.current.loading).toBe(false);
});

it("reloads a resource explicitly and does not refetch for a plain rerender", async () => {
  let calls = 0;
  const load = () => {
    calls += 1;
    return Promise.resolve(calls);
  };
  const { result, rerender } = renderHook(() =>
    useResource("hook:reload", load),
  );
  await waitFor(() => expect(result.current.data).toBe(1));

  rerender();
  await flush();
  expect(calls).toBe(1);

  act(() => {
    result.current.reload();
  });
  await waitFor(() => expect(result.current.data).toBe(2));
  expect(calls).toBe(2);
});

it("refetches a cached value on next subscribe after its max age", async () => {
  let now = 1_000;
  const cache = createResourceCache({ maxAgeMs: 1_000, now: () => now });
  let calls = 0;
  const load = () => Promise.resolve(`v${++calls}`);
  await cache.ensure("max-age:one", load);
  expect(calls).toBe(1);

  now += 999;
  await cache.ensure("max-age:one", load);
  expect(calls).toBe(1);

  now += 1;
  const seen: (string | undefined)[] = [];
  const unsubscribe = cache.subscribe("max-age:one", () => {
    seen.push(cache.snapshot<string>("max-age:one").data);
  });
  await flush();
  await flush();
  expect(calls).toBe(2);
  expect(cache.snapshot<string>("max-age:one").data).toBe("v2");
  expect(seen.at(-1)).toBe("v2");
  unsubscribe();
});

it("refetches a mounted key when the window regains focus", async () => {
  let calls = 0;
  const load = () => Promise.resolve(++calls);
  const { result } = renderHook(() => useResource("hook:focus", load));
  await waitFor(() => expect(result.current.data).toBe(1));

  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await waitFor(() => expect(result.current.data).toBe(2));
  expect(calls).toBe(2);
});

it("keeps an entry during the eviction grace and evicts it with no listeners", async () => {
  const cache = createResourceCache({ evictionGraceMs: 25 });
  let calls = 0;
  const load = () => Promise.resolve(++calls);
  await cache.ensure("evict:one", load);
  const unsubscribe = cache.subscribe("evict:one", () => {});
  unsubscribe();

  const resubscribed = cache.subscribe("evict:one", () => {});
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(cache.snapshot<number>("evict:one").data).toBe(1);
  resubscribed();

  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(cache.snapshot<number>("evict:one")).toMatchObject({
    data: undefined,
    loading: true,
    loaded: false,
  });

  await cache.ensure("evict:one", load);
  expect(calls).toBe(2);
});

it("useLoad exposes pending, error and a stable reload callback", async () => {
  const first = deferred<string>();
  const second = deferred<string>();
  let calls = 0;
  const load = () => {
    calls += 1;
    return calls === 1 ? first.promise : second.promise;
  };
  const { result, rerender } = renderHook(() => useLoad(load));
  expect(result.current.loading).toBe(true);
  const reload = result.current.reload;

  rerender();
  expect(result.current.reload).toBe(reload);

  first.reject(new Error("offline"));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.error).toBe("offline");
  expect(result.current.data).toBeUndefined();

  act(() => {
    result.current.reload();
  });
  expect(result.current.loading).toBe(true);
  expect(result.current.error).toBeUndefined();
  expect(result.current.data).toBeUndefined();

  second.resolve("ready");
  await waitFor(() => expect(result.current.data).toBe("ready"));
  expect(result.current.loading).toBe(false);
  expect(result.current.error).toBeUndefined();
});

it("useLoad keeps the last data when a reload fails", async () => {
  let step = 0;
  const load = () => {
    step += 1;
    return step === 1
      ? Promise.resolve("first")
      : Promise.reject(new Error("refresh failed"));
  };
  const { result } = renderHook(() => useLoad(load));
  await waitFor(() => expect(result.current.data).toBe("first"));
  expect(result.current.loading).toBe(false);

  act(() => {
    result.current.reload();
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data).toBe("first");
  expect(result.current.error).toBe("refresh failed");
});

it("useAction tracks pending, maps errors and keeps callbacks stable", async () => {
  const gate = deferred<number>();
  const { result, rerender } = renderHook(() => useAction());
  const run = result.current.run;
  const runDetailed = result.current.runDetailed;
  expect(result.current.pending).toBe(false);

  rerender();
  expect(result.current.run).toBe(run);
  expect(result.current.runDetailed).toBe(runDetailed);

  let pending!: ReturnType<typeof result.current.runDetailed>;
  act(() => {
    pending = result.current.runDetailed(() => gate.promise);
  });
  expect(result.current.pending).toBe(true);
  await act(async () => {
    gate.resolve(7);
    await pending;
  });
  expect(await pending).toEqual({ value: 7 });
  expect(result.current.pending).toBe(false);
  expect(result.current.error).toBeUndefined();

  const failed = await act(async () =>
    result.current.runDetailed(() => Promise.reject(new Error("nope"))),
  );
  expect(failed).toEqual({ failure: expect.any(Error) });
  expect(result.current.error).toBe("nope");
  expect(result.current.pending).toBe(false);

  const skipped = await act(async () =>
    result.current.run(() => Promise.reject(new Error("bad"))),
  );
  expect(skipped).toBeUndefined();
  expect(result.current.error).toBe("bad");
});
