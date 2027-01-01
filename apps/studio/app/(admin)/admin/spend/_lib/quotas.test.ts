import { describe, expect, it } from "vitest";

import { amount, limitOf, withLimit } from "./quotas";

const quotas = { user: { daily: 1 }, agent: {} };

describe("spend limits form", () => {
  it("sets and removes one agent's limit without touching the others", () => {
    const one = withLimit(quotas, { kind: "agents", id: "a" }, { daily: 10 });
    const two = withLimit(one, { kind: "agents", id: "b" }, { monthly: 5 });
    expect(two.agents).toEqual({ a: { daily: 10 }, b: { monthly: 5 } });
    expect(two.user).toEqual({ daily: 1 });
    expect(withLimit(two, { kind: "agents", id: "a" }, {}).agents).toEqual({
      b: { monthly: 5 },
    });
    expect(limitOf(two, { kind: "agents", id: "a" })).toEqual({ daily: 10 });
    expect(limitOf(two, { kind: "company" })).toEqual({});
  });

  it("reads a blank field as no limit and keeps zero", () => {
    expect(amount("")).toBeUndefined();
    expect(amount(0)).toBe(0);
    expect(amount("2.5")).toBe(2.5);
  });
});
