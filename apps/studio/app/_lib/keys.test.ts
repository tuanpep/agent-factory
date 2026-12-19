import { afterEach, expect, it } from "vitest";

import { invalidateEvent, invalidationPrefixes, Keys } from "./keys";
import {
  clearClientCache,
  matchesKeyPrefix,
  resourceCache,
} from "./use-request";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function seedWithSubscriber<T>(
  key: string,
  load: () => Promise<T>,
): Promise<() => void> {
  await resourceCache.ensure(key, load);
  return resourceCache.subscribe(key, () => {});
}

afterEach(() => clearClientCache());

it("builds every key under its resource prefix using the matching segment rules", () => {
  const keys: [string, string][] = [
    [Keys.agent.specs, Keys.agent.prefix],
    [Keys.agent.detail("agt_1"), Keys.agent.prefix],
    [Keys.toolbox.list, Keys.toolbox.prefix],
    [Keys.toolbox.detail("tbx_1"), Keys.toolbox.prefix],
    [Keys.toolbox.versions("tbx_1"), Keys.toolbox.prefix],
    [Keys.toolbox.reviews("tbx_1"), Keys.toolbox.prefix],
    [Keys.toolbox.version("tbx_1", 2), Keys.toolbox.prefix],
    [Keys.registry.list(), Keys.registry.prefix],
    [Keys.registry.list("kind=skill"), Keys.registry.prefix],
    [Keys.registry.categories, Keys.registry.prefix],
    [Keys.registry.item("reg_1"), Keys.registry.prefix],
    [Keys.registry.usage("reg_1"), Keys.registry.prefix],
    [Keys.registry.reviews("reg_1"), Keys.registry.reviewsPrefix],
    [Keys.catalog.tools(), Keys.catalog.prefix],
    [Keys.catalog.tools("q=orders"), Keys.catalog.prefix],
    [Keys.catalog.categories, Keys.catalog.prefix],
    [Keys.review.queue("pending"), Keys.review.prefix],
    [Keys.review.pending, Keys.review.prefix],
    [Keys.provider.list, Keys.provider.prefix],
    [Keys.user.list, Keys.user.prefix],
    [Keys.secret.list, Keys.secret.prefix],
    [Keys.settings.info, Keys.settings.prefix],
    [Keys.settings.ceiling, Keys.settings.prefix],
  ];

  for (const [key, prefix] of keys) {
    expect(matchesKeyPrefix(key, prefix)).toBe(true);
  }
  expect(matchesKeyPrefix(Keys.agent.specs, Keys.toolbox.prefix)).toBe(false);
});

it("maps domain events to the resource prefixes they invalidate", () => {
  for (const event of [
    "toolbox.published",
    "toolbox.rolledBack",
    "toolbox.reviewDecided",
  ] as const) {
    expect(invalidationPrefixes(event)).toEqual([
      Keys.toolbox.prefix,
      Keys.review.prefix,
      Keys.catalog.prefix,
    ]);
  }
  expect(invalidationPrefixes("toolbox.reviewSubmitted")).toEqual([
    Keys.toolbox.prefix,
    Keys.review.prefix,
  ]);
  expect(invalidationPrefixes("registry.saved")).toEqual([
    Keys.registry.prefix,
    Keys.catalog.prefix,
  ]);
  expect(invalidationPrefixes("agent.saved")).toEqual([Keys.agent.prefix]);
});

it("refreshes the mounted catalog after publish, rollback and review decision", async () => {
  for (const event of [
    "toolbox.published",
    "toolbox.rolledBack",
    "toolbox.reviewDecided",
  ] as const) {
    clearClientCache();
    let loads = 0;
    const load = () => Promise.resolve(++loads);
    const unsubscribe = await seedWithSubscriber(Keys.catalog.tools(), load);
    expect(loads).toBe(1);

    invalidateEvent(event);
    await flush();

    expect(loads).toBe(2);
    expect(resourceCache.snapshot<number>(Keys.catalog.tools()).data).toBe(2);
    unsubscribe();
  }
});

it("refreshes the mounted catalog after a registry save or accepted MCP review", async () => {
  for (const event of ["registry.saved", "registry.reviewAccepted"] as const) {
    clearClientCache();
    let catalogLoads = 0;
    const catalog = await seedWithSubscriber(Keys.catalog.tools(), () =>
      Promise.resolve(++catalogLoads),
    );
    let registryLoads = 0;
    const registry = await seedWithSubscriber(Keys.registry.list(), () =>
      Promise.resolve(++registryLoads),
    );

    invalidateEvent(event);
    await flush();

    expect(catalogLoads).toBe(2);
    if (event === "registry.saved") expect(registryLoads).toBe(2);
    catalog();
    registry();
  }
});

it("leaves unrelated mounted resources untouched", async () => {
  let agentLoads = 0;
  const agents = await seedWithSubscriber(Keys.agent.specs, () =>
    Promise.resolve(++agentLoads),
  );
  let catalogLoads = 0;
  const catalog = await seedWithSubscriber(Keys.catalog.tools(), () =>
    Promise.resolve(++catalogLoads),
  );

  invalidateEvent("toolbox.published");
  await flush();

  expect(agentLoads).toBe(1);
  expect(catalogLoads).toBe(2);
  agents();
  catalog();
});
