import { expect, it } from "vitest";

import { isAllowed } from "./api-access";

it("forwards what Chat calls", () => {
  expect(isAllowed("GET", "/api/agents")).toBe(true);
  expect(isAllowed("POST", "/api/runs")).toBe(true);
  expect(isAllowed("GET", "/api/runs/run_1-a/events")).toBe(true);
  expect(isAllowed("POST", "/api/permissions/per_1/reply")).toBe(true);
});

it("keeps agent building out", () => {
  expect(isAllowed("POST", "/api/agents")).toBe(false);
  expect(isAllowed("GET", "/api/agents/agt_1")).toBe(false);
  expect(isAllowed("DELETE", "/api/agents/agt_1")).toBe(false);
  expect(isAllowed("GET", "/api/registry")).toBe(false);
  expect(isAllowed("PUT", "/api/settings/ceiling")).toBe(false);
  expect(isAllowed("GET", "/api/runs/a%2F..%2Fregistry")).toBe(false);
});
