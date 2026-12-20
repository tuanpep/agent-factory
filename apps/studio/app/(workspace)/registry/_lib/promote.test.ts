import { afterEach, expect, it, vi } from "vitest";
import { Client } from "@xone/contracts/client";

import {
  fetchItemLabels,
  gateFailureMessages,
  getLabelGate,
  isGateFailure,
  labelNames,
  promoteLabel,
  runRegistryChecks,
  setLabelGate,
} from "./promote";

const ITEM_ID = "skl_01900000-0000-7000-8000-000000000011";
const STAMP = "2026-01-15T10:30:00.000Z";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("orders default labels then extras already set on the item", () => {
  expect(labelNames({})).toEqual(["production", "staging"]);
  expect(labelNames({ canary: 2, production: 1 })).toEqual([
    "production",
    "staging",
    "canary",
  ]);
});

it("extracts gate failure messages from promote errors", () => {
  const cause = new Client.Error(400, "gate failed", [
    {
      path: ["gate"],
      message: "Label requires passing agent tests; 1 case(s) failed",
    },
    { path: ["gate", "tests"], message: "Agent 'a' case 'b': failed" },
    { path: ["version"], message: "ignored" },
  ]);
  expect(isGateFailure(cause)).toBe(true);
  expect(gateFailureMessages(cause)).toEqual([
    "Label requires passing agent tests; 1 case(s) failed",
    "Agent 'a' case 'b': failed",
  ]);
  expect(isGateFailure(new Error("other"))).toBe(false);
});

it("fetches labels, checks, gate and promote through registry routes", async () => {
  const item = {
    id: ITEM_ID,
    kind: "skill",
    name: "refunds",
    description: "How to refund",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { body: "Confirm the order.", files: [] },
    labels: { production: 1 },
  };
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url.endsWith(`/api/registry/${ITEM_ID}`) &&
        (!init || !init.method || init.method === "GET")
      ) {
        return json(item);
      }
      if (
        url.endsWith(`/api/registry/${ITEM_ID}/checks`) &&
        init?.method === "POST"
      ) {
        return json([
          {
            level: "warning",
            path: "description",
            message: "Add a description",
          },
        ]);
      }
      if (
        url.endsWith(`/api/registry/${ITEM_ID}/labels/production/gate`) &&
        (!init || !init.method || init.method === "GET")
      ) {
        return json({ requireTests: false });
      }
      if (
        url.endsWith(`/api/registry/${ITEM_ID}/labels/production/gate`) &&
        init?.method === "PUT"
      ) {
        return json(JSON.parse(String(init.body)));
      }
      if (
        url.endsWith(`/api/registry/${ITEM_ID}/labels/production`) &&
        init?.method === "PUT"
      ) {
        return json({ ...item, labels: { production: 2 } });
      }
      return json({ error: { code: "not_found", message: "missing" } }, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchItemLabels(ITEM_ID)).resolves.toEqual({ production: 1 });
  await expect(runRegistryChecks(ITEM_ID)).resolves.toEqual([
    { level: "warning", path: "description", message: "Add a description" },
  ]);
  await expect(getLabelGate(ITEM_ID, "production")).resolves.toEqual({
    requireTests: false,
  });
  await expect(
    setLabelGate(ITEM_ID, "production", { requireTests: true }),
  ).resolves.toEqual({ requireTests: true });
  await expect(
    promoteLabel(ITEM_ID, "production", { version: 2, reason: "Ship" }),
  ).resolves.toMatchObject({
    item: { id: ITEM_ID },
    labels: { production: 2 },
  });
});
