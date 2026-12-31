import { expect, it } from "vitest";

import {
  ceilingChanged,
  ceilingValue,
  policyOptions,
  validateCeilingValue,
} from "./ceiling";

const POLICY_A = "pol_01900000-0000-7000-8000-000000000001";
const POLICY_B = "pol_01900000-0000-7000-8000-000000000002";

it("maps the stored ceiling to a select value and back", () => {
  expect(ceilingValue(undefined)).toBe("");
  expect(ceilingValue({ policyID: null })).toBe("");
  expect(ceilingValue({ policyID: POLICY_A })).toBe(POLICY_A);

  expect(validateCeilingValue("")).toEqual({ input: { policyID: null } });
  expect(validateCeilingValue(POLICY_A)).toEqual({
    input: { policyID: POLICY_A },
  });
});

it("rejects an invalid policy selection", () => {
  const invalid = validateCeilingValue("not-a-policy");
  expect(invalid).toEqual({
    issues: { policyID: "Expected an ID starting with pol_" },
  });
});

it("detects whether the selection changed from the stored ceiling", () => {
  expect(ceilingChanged({ policyID: null }, "")).toBe(false);
  expect(ceilingChanged(undefined, "")).toBe(false);
  expect(ceilingChanged({ policyID: POLICY_A }, POLICY_A)).toBe(false);
  expect(ceilingChanged({ policyID: POLICY_A }, "")).toBe(true);
  expect(ceilingChanged({ policyID: null }, POLICY_A)).toBe(true);
  expect(ceilingChanged({ policyID: POLICY_A }, POLICY_B)).toBe(true);
});

it("builds select options with the platform default first", () => {
  const policies = [
    { id: POLICY_A, name: "baseline" },
    { id: POLICY_B, name: "strict" },
  ];
  expect(policyOptions(policies, "", "Platform settings default")).toEqual([
    { value: "", label: "Platform settings default" },
    { value: POLICY_A, label: "baseline" },
    { value: POLICY_B, label: "strict" },
  ]);
  expect(
    policyOptions(policies, POLICY_A, "Platform settings default"),
  ).toEqual([
    { value: "", label: "Platform settings default" },
    { value: POLICY_A, label: "baseline" },
    { value: POLICY_B, label: "strict" },
  ]);
});

it("keeps a selected policy visible when it is missing from the list", () => {
  expect(
    policyOptions(
      [{ id: POLICY_A, name: "baseline" }],
      POLICY_B,
      "Platform settings default",
    ),
  ).toEqual([
    { value: "", label: "Platform settings default" },
    { value: POLICY_A, label: "baseline" },
    { value: POLICY_B, label: POLICY_B },
  ]);
});
