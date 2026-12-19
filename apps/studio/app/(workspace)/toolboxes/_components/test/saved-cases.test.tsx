import type { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";

import { render } from "@/test/render";
import { SavedTestsSection } from "./saved-cases";

const mocks = vi.hoisted(() => ({
  test: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      test: (...args: unknown[]) => mocks.test(...args),
    },
  },
}));

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000001";

function request(
  overrides: Partial<Toolbox.TestRequest> = {},
): Toolbox.TestRequest {
  return {
    method: "GET",
    url: "https://orders.example/api/orders/42",
    headers: { accept: "application/json" },
    ...overrides,
  };
}

function Harness({
  initial,
  readOnly = false,
}: {
  initial: Toolbox.TestCase[];
  readOnly?: boolean;
}) {
  const [tests, setTests] = useState(initial);
  const [calls, setCalls] = useState<Toolbox.TestCase[][]>([]);
  return (
    <>
      <SavedTestsSection
        toolboxID={TOOLBOX_ID}
        tests={tests}
        operations={["get_order", "save_order"]}
        readOnly={readOnly}
        onChange={(next) => {
          setCalls((current) => [...current, next]);
          setTests(next);
        }}
      />
      <output data-testid="calls">{calls.length}</output>
    </>
  );
}

beforeEach(() => {
  mocks.test.mockReset();
});

it("edits saved cases with contract validation, adds defaults and removes them", () => {
  render(
    <Harness
      initial={[
        {
          operation: "get_order",
          arguments: { id: "42" },
          assertions: [{ status: "2xx" }],
        },
      ]}
    />,
  );
  expect(screen.getByText("Test case 1")).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Operation" })).toHaveValue(
    "get_order",
  );
  const args = screen.getByLabelText("Arguments (JSON)");
  expect(args).toHaveValue(JSON.stringify({ id: "42" }, null, 2));

  fireEvent.change(args, { target: { value: "[1]" } });
  expect(screen.getByText("Enter a JSON object.")).toBeInTheDocument();

  fireEvent.change(args, { target: { value: '{"id":"99"}' } });
  expect(screen.queryByText("Enter a JSON object.")).toBeNull();

  const assertions = screen.getByLabelText("Assertions (JSON)");
  fireEvent.change(assertions, { target: { value: "{}" } });
  expect(
    screen.getByText("Enter a JSON array of valid assertions."),
  ).toBeInTheDocument();
  fireEvent.change(assertions, {
    target: { value: '[{"path":"$.status","exists":true}]' },
  });
  expect(
    screen.queryByText("Enter a JSON array of valid assertions."),
  ).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Add test case" }));
  expect(screen.getByText("Test case 2")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Remove test case 2" }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove test case 1" }));
  expect(screen.queryByText("Test case 2")).toBeNull();
  expect(screen.getByText("Test case 1")).toBeInTheDocument();
  expect(screen.getByLabelText("Arguments (JSON)")).toHaveValue("{}");
  expect(screen.getByLabelText("Assertions (JSON)")).toHaveValue(
    JSON.stringify([{ status: "2xx" }], null, 2),
  );
});

it("passes a live 4xx case when the saved assertions expect 4xx", async () => {
  mocks.test.mockResolvedValueOnce({
    passed: false,
    confirmationRequired: false,
    operation: "get_order",
    request: request(),
    output: "",
    error: "Error: Request failed with status 404 Not Found",
  });
  render(
    <Harness
      initial={[
        {
          operation: "get_order",
          arguments: { id: "missing" },
          assertions: [{ status: "4xx" }],
        },
      ]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Run test case 1" }));
  expect((await screen.findAllByText("Passed")).length).toBeGreaterThan(0);
  expect(screen.queryByText("Failed")).toBeNull();
});

it("runs a saved case live, evaluates assertions and records a fixture", async () => {
  mocks.test.mockResolvedValueOnce({
    passed: true,
    confirmationRequired: false,
    operation: "get_order",
    request: request(),
    output: '{"id":"42","status":"paid"}',
  });
  render(
    <Harness
      initial={[
        {
          operation: "get_order",
          arguments: { id: "42" },
          assertions: [{ status: "2xx" }, { path: "$.status", equals: "paid" }],
        },
      ]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Run test case 1" }));
  await waitFor(() =>
    expect(mocks.test).toHaveBeenCalledWith(TOOLBOX_ID, {
      operation: "get_order",
      arguments: { id: "42" },
    }),
  );
  expect((await screen.findAllByText("Passed")).length).toBeGreaterThan(0);
  expect(
    screen.getByText("GET https://orders.example/api/orders/42"),
  ).toBeInTheDocument();
  expect(screen.getByText(/Captured/)).toBeInTheDocument();
  expect(
    screen.getAllByText('{"id":"42","status":"paid"}').length,
  ).toBeGreaterThan(0);
});

it("confirms write cases and reports assertion failures", async () => {
  mocks.test
    .mockResolvedValueOnce({
      passed: false,
      confirmationRequired: true,
      confirmationToken: "token-1",
      operation: "save_order",
      request: request({ method: "POST" }),
    })
    .mockResolvedValueOnce({
      passed: true,
      confirmationRequired: false,
      operation: "save_order",
      request: request({ method: "POST" }),
      output: '{"id":"42","status":"open"}',
    });
  render(
    <Harness
      initial={[
        {
          operation: "save_order",
          arguments: { title: "new" },
          assertions: [{ path: "$.status", equals: "paid" }],
        },
      ]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Run test case 1" }));
  expect(
    await screen.findByText(
      "This write test needs confirmation before sending.",
    ),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() =>
    expect(mocks.test).toHaveBeenLastCalledWith(TOOLBOX_ID, {
      operation: "save_order",
      arguments: { title: "new" },
      confirm: true,
      confirmationToken: "token-1",
    }),
  );
  expect((await screen.findAllByText("Failed")).length).toBeGreaterThan(0);
  expect(
    screen.getByText(/expected path '\$\.status' to equal "paid"/),
  ).toBeInTheDocument();
});

it("shows a disabled run reason and read-only controls", () => {
  render(
    <SavedTestsSection
      toolboxID={TOOLBOX_ID}
      tests={[
        {
          operation: "get_order",
          arguments: {},
          assertions: [],
        },
      ]}
      operations={["get_order"]}
      readOnly
      runDisabledReason="Save the draft before testing."
      onChange={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Run test case 1" }),
  ).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Remove test case 1" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Add test case" })).toBeNull();
});
