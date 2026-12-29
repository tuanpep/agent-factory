import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";
import { inWorkspace } from "@/test/workspace";

import {
  canMaintainToolbox,
  forkDefaults,
  forkInput,
  maintainerIDsOf,
  maintainersInput,
} from "./settings";

const OWNER_ID = "usr_01900000-0000-7000-8000-000000000001";
const OTHER_ID = "usr_01900000-0000-7000-8000-000000000002";

it("validates maintainers and visibility with the contracts schema", () => {
  expect(
    maintainersInput([` ${OWNER_ID} `, OWNER_ID, OTHER_ID], "org"),
  ).toEqual({
    input: { maintainers: [OWNER_ID, OTHER_ID], visibility: "org" },
  });
  expect(maintainersInput([], "private")).toMatchObject({
    issues: { maintainers: expect.any(String) },
  });
  expect(maintainersInput([OWNER_ID], "public" as never)).toMatchObject({
    issues: { visibility: expect.any(String) },
  });
});

it("resolves maintainers and who may edit them", () => {
  const detail = {
    ownerID: OWNER_ID,
    maintainers: [{ id: OWNER_ID, name: "Owner" }],
  };
  expect(maintainerIDsOf(detail)).toEqual([OWNER_ID]);
  expect(maintainerIDsOf({ ownerID: OWNER_ID })).toEqual([OWNER_ID]);
  expect(maintainerIDsOf({ ownerID: null })).toEqual([]);
  expect(
    canMaintainToolbox({ id: OWNER_ID, role: "contributor" }, detail),
  ).toBe(true);
  expect(
    canMaintainToolbox({ id: OTHER_ID, role: "contributor" }, detail),
  ).toBe(false);
  expect(canMaintainToolbox({ id: OTHER_ID, role: "admin" }, detail)).toBe(
    true,
  );
});

it("builds fork defaults and validates fork input", () => {
  expect(forkDefaults({ name: "orders", prefix: "orders" })).toEqual({
    name: "orders-fork",
    prefix: "orders-fork",
  });
  expect(
    forkDefaults({ name: "orders", prefix: "a".repeat(24) }).prefix.length,
  ).toBeLessThanOrEqual(24);
  expect(
    forkInput({ name: " copy ", prefix: " copy ", description: " D " }),
  ).toEqual({
    input: { name: "copy", prefix: "copy", description: "D" },
  });
  expect(
    forkInput({ name: "copy", prefix: "Bad Prefix", description: "" }),
  ).toMatchObject({ issues: { prefix: expect.any(String) } });
  expect(Toolbox.ForkInput.parse({ name: "a", prefix: "b" })).toMatchObject({
    description: "",
  });
});

it("withholds toolbox maintenance from a workspace viewer", () => {
  const detail = {
    ownerID: OWNER_ID,
    maintainers: [{ id: OWNER_ID, name: "Owner" }],
  };
  const owner = { id: OWNER_ID, role: "contributor" as const };
  expect(canMaintainToolbox(inWorkspace(owner, "viewer"), detail)).toBe(false);
  expect(canMaintainToolbox(inWorkspace(owner, "builder"), detail)).toBe(true);
  expect(canMaintainToolbox(inWorkspace(owner, "viewer", false), detail)).toBe(
    true,
  );
});
