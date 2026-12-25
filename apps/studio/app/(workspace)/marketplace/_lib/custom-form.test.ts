import { expect, it } from "vitest";

import {
  emptyCustomForm,
  prefixFromName,
  validateCustomForm,
} from "./custom-form";

it("builds a prefix from the toolbox name", () => {
  expect(prefixFromName("Orders API")).toBe("orders-api");
});

it("rejects an incomplete HTTP custom connection", () => {
  const found = validateCustomForm(emptyCustomForm());
  expect("issues" in found).toBe(true);
});

it("accepts a complete HTTP custom connection", () => {
  const found = validateCustomForm({
    ...emptyCustomForm(),
    name: "orders",
    prefix: "orders",
    baseUrl: "https://api.orders.example.com",
    operationName: "list_orders",
    operationDescription: "List orders.",
    path: "/orders",
    auth: "bearer",
  });
  expect(found).toEqual({
    input: {
      kind: "api",
      name: "orders",
      prefix: "orders",
      description: "",
      baseUrl: "https://api.orders.example.com",
      operationName: "list_orders",
      operationDescription: "List orders.",
      method: "GET",
      path: "/orders",
      auth: { type: "bearer" },
    },
  });
});
