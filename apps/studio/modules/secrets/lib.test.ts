import { expect, it } from "vitest";

import { validateSecret } from "./lib";

it("validates a secret name and value with the contracts schemas", () => {
  expect(validateSecret({ name: " ORDERS_TOKEN ", value: "private-token" })).toEqual({
    name: "ORDERS_TOKEN",
    input: { value: "private-token" },
  });
  const short = validateSecret({ name: "ORDERS_TOKEN", value: "short" });
  expect(short).toHaveProperty("issues.value");
});

it("reports a bad secret name and an empty value", () => {
  const invalid = validateSecret({ name: "bad-name", value: "" });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(invalid.issues.name).toContain("ORDERS_TOKEN");
    expect(invalid.issues).toHaveProperty("value");
  }
});
