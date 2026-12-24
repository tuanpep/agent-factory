import { expect, it } from "vitest";

import { releaseEffect, releaseState } from "./workbench";

const policy = (labels?: Record<string, number>) => ({
  kind: "policy" as const,
  ...(labels ? { labels } : {}),
});

it("waits for the step that is not done yet", () => {
  expect(releaseState(undefined)).toEqual({ status: "new" });
  expect(releaseState(policy())).toEqual({
    status: "unpublished",
    action: "publish",
  });
  expect(releaseState(policy({ latest: 2 }))).toEqual({
    status: "notLive",
    latest: 2,
    action: "makeLive",
  });
  expect(releaseState(policy({ latest: 3, production: 2 }))).toEqual({
    status: "pending",
    live: 2,
    latest: 3,
    action: "makeLive",
  });
  expect(releaseState(policy({ latest: 3, production: 3 }))).toEqual({
    status: "live",
    live: 3,
  });
});

it("never offers to make a guardrail live, since labels do not reach agents", () => {
  expect(
    releaseState({ kind: "guardrail", labels: { latest: 2, production: 1 } }),
  ).toEqual({ status: "latest", latest: 2 });
});

it("states the effect by kind and ceiling use", () => {
  expect(releaseEffect("guardrail", false)).toBe("guardrail");
  expect(releaseEffect("policy", true)).toBe("ceiling");
  expect(releaseEffect("skill", false)).toBe("default");
});
