import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  DRAFT_HASH,
  PUBLISHED_HASH,
  STAMP,
  TEST_ID,
  TOOLBOX_ID,
  admin,
  cleanupVersionsTest,
  detail,
  mocks,
  renderEditor,
  resetVersionsTest,
  spec,
  versionDetail,
  versionSummary,
} from "./versions-test-support";

vi.setConfig({ testTimeout: 20000 });

beforeEach(resetVersionsTest);
afterEach(cleanupVersionsTest);

it("shows published status, versions and a version detail with changes, snapshots, tests and references", async () => {
  const v1 = versionDetail(1, "published", {
    spec: spec("orders", "Old orders."),
    tools: [
      {
        toolName: "orders_get_order",
        definition: {
          name: "orders_get_order",
          description: "Old order lookup.",
          parameters: { type: "object" },
          strict: true,
        },
        hash: "old-hash",
      },
    ],
  });
  const v2 = versionDetail(2, "published", {
    note: "Second release",
    spec: spec("orders", "Read orders now."),
    tools: [
      {
        toolName: "orders_get_order",
        definition: {
          name: "orders_get_order",
          description: "Look up one order.",
          parameters: { type: "object" },
          strict: true,
        },
        hash: "new-hash",
      },
    ],
    tests: [
      {
        id: TEST_ID,
        toolboxID: TOOLBOX_ID,
        version: 2,
        operation: "get_order",
        input: {},
        result: {
          passed: true,
          confirmationRequired: false,
          operation: "get_order",
          request: {
            method: "GET",
            url: "https://orders.example/api/orders/1",
            headers: {},
          },
        },
        passed: true,
        createdAt: STAMP,
      },
    ],
    references: [
      {
        agentID: "agt_01900000-0000-7000-8000-000000000011",
        agentName: "agent-one",
        version: 2,
        tools: ["orders_get_order"],
      },
    ],
  });
  mocks.version.mockImplementation(async (_id: string, version: number) =>
    version === 2 ? v2 : v1,
  );
  mocks.versions.mockResolvedValueOnce([
    versionSummary(1, "published"),
    versionSummary(2, "published", { note: "Second release" }),
    versionSummary(3, "draft"),
  ]);
  renderEditor({ user: admin, initial: detail({ ownerID: null }) });
  await screen.findByRole("table", { name: "Toolbox versions" });

  const status = screen.getByRole("region", { name: "Published status" });
  expect(within(status).getByText("Published version v2")).toBeInTheDocument();
  expect(
    within(status).getByText("Differs from published"),
  ).toBeInTheDocument();
  expect(within(status).getByText(DRAFT_HASH)).toBeInTheDocument();
  expect(within(status).getByText(PUBLISHED_HASH)).toBeInTheDocument();
  expect(screen.getByText("Note: Second release")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "View version 2" }));
  await waitFor(() =>
    expect(mocks.version).toHaveBeenCalledWith(TOOLBOX_ID, 2),
  );
  expect(mocks.version).toHaveBeenCalledWith(TOOLBOX_ID, 1);
  expect(await screen.findByText("Version v2")).toBeInTheDocument();
  expect(screen.getByText("Changes from v1")).toBeInTheDocument();
  expect(document.body).toHaveTextContent('"description": "Read orders now."');
  expect(screen.getByText("Tool definition snapshots")).toBeInTheDocument();
  expect(screen.getAllByText("orders_get_order").length).toBeGreaterThan(0);
  expect(screen.getByText("Test results for this content")).toBeInTheDocument();
  expect(screen.getByText(/get_order: Passed/)).toBeInTheDocument();
  expect(screen.getByText("Referenced agents")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "agent-one" })).toBeInTheDocument();
});
