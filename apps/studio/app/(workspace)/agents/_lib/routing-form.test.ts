import { expect, it } from "vitest";

import { emptyDraft, toInput } from "./agent-form";
import {
  newRouting,
  newRule,
  predicateValues,
  promptKey,
  promptRef,
  withProfile,
} from "./routing-form";

const BLOCK = "prm_01900000-0000-7000-8000-000000000001";

it("keeps labelled prompt refs and types values by the declared input", () => {
  const labelled = { prompt: BLOCK, label: "staging" } as const;
  expect(promptRef(promptKey(labelled as never))).toEqual(labelled);
  expect(promptRef(promptKey(BLOCK as never))).toBe(BLOCK);
  expect(predicateValues("integer", ["2", " ", "x"])).toEqual([2, "x"]);
  expect(predicateValues("boolean", ["true"])).toEqual([true]);
  expect(predicateValues(undefined, ["eu"])).toEqual(["eu"]);
  expect(withProfile({ prompts: [], profile: "eu" }, " ")).toEqual({
    prompts: [],
  });
});

it("saves the rules and reports what is wrong with them at their fields", () => {
  const routing = newRouting();
  const draft = { ...emptyDraft(), name: "clerk", routing };
  const incomplete = toInput(draft);
  expect("issues" in incomplete && Object.keys(incomplete.issues)).toContain(
    "routing.rules.0.when.0.in",
  );

  const rule = {
    ...newRule([]),
    when: [{ field: "user.region", in: ["eu"] }],
  };
  const saved = toInput({
    ...draft,
    routing: { ...routing, rules: [rule] },
  });
  expect("input" in saved && saved.input.routing?.rules).toEqual([rule]);
  expect(newRule([rule]).id).toBe("rule-2");
});
