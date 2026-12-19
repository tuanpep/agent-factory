import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  assertionsText,
  emptyTestCase,
  evaluateAssertions,
  evaluateCaseResult,
  parseArgumentsJson,
  parseAssertionsJson,
  parseJsonPath,
} from "./saved-tests";

function result(
  overrides: Partial<Toolbox.TestResult> = {},
): Toolbox.TestResult {
  return {
    passed: true,
    confirmationRequired: false,
    operation: "get_order",
    request: {
      method: "GET",
      url: "https://orders.example/orders/1",
      headers: {},
    },
    output: '{"id":"1","status":"paid"}',
    ...overrides,
  };
}

it("parses saved case JSON with field errors instead of throwing", () => {
  expect(parseArgumentsJson("")).toEqual({ arguments: {} });
  expect(parseArgumentsJson("[1]")).toEqual({ error: "invalid" });
  expect(parseArgumentsJson('{"id":"1"}')).toEqual({ arguments: { id: "1" } });
  expect(parseAssertionsJson("")).toEqual({ assertions: [] });
  expect(parseAssertionsJson("{}")).toEqual({ error: "invalid" });
  expect(
    parseAssertionsJson('[{"status":"2xx"},{"path":"$.id","exists":true}]'),
  ).toEqual({
    assertions: [{ status: "2xx" }, { path: "$.id", exists: true }],
  });
  expect(assertionsText(emptyTestCase("get_order"))).toContain('"2xx"');
});

it("evaluates status, path and schema assertions against a test result", () => {
  expect(
    evaluateAssertions(
      [
        { status: "2xx" },
        { path: "$.status", equals: "paid" },
        { path: "$.missing", exists: false },
      ],
      result(),
    ),
  ).toEqual({ passed: true, failures: [] });

  const failed = evaluateAssertions(
    [
      { status: "4xx" },
      { matchesOutputSchema: true },
      { path: "$.status", equals: "open" },
      { path: "$.missing", exists: true },
    ],
    result(),
  );
  expect(failed.passed).toBe(false);
  expect(failed.failures).toEqual(
    expect.arrayContaining([
      expect.stringContaining("expected status 4xx"),
      expect.stringContaining("no output schema"),
      expect.stringContaining("expected path '$.status' to equal \"open\""),
      expect.stringContaining("expected path '$.missing' to exist"),
    ]),
  );

  const httpFailure = evaluateAssertions(
    [{ status: "5xx" }],
    result({
      passed: false,
      output: "",
      error: "Request failed with status 503",
    }),
  );
  expect(httpFailure).toEqual({ passed: true, failures: [] });

  expect(
    evaluateAssertions(
      [{ path: "$.id", exists: true }],
      result({ output: "not json" }),
    ),
  ).toMatchObject({ passed: false });
});

it("evaluates live non-2xx results by the asserted status like the check runner", () => {
  const httpFailure = result({
    passed: false,
    output: "",
    error: "Error: Request failed with status 404 Not Found",
  });
  expect(
    evaluateCaseResult({ assertions: [{ status: "4xx" }] }, httpFailure),
  ).toEqual({ passed: true, failures: [] });

  const mismatch = evaluateCaseResult(
    { assertions: [{ status: "2xx" }] },
    httpFailure,
  );
  expect(mismatch.passed).toBe(false);
  expect(mismatch.failures).toEqual([
    expect.stringContaining("expected status 2xx"),
  ]);

  const unasserted = evaluateCaseResult(
    { assertions: [{ path: "$.id", exists: true }] },
    httpFailure,
  );
  expect(unasserted.passed).toBe(false);
  expect(unasserted.failures).toContain(httpFailure.error);

  expect(
    evaluateCaseResult(
      { assertions: [{ status: "4xx" }] },
      result({
        passed: false,
        output: "",
        error: "Error: Request timed out after 5000 ms.",
      }),
    ).failures,
  ).toContain("Error: Request timed out after 5000 ms.");
});

it("parses JSON paths including numeric and quoted keys", () => {
  expect(parseJsonPath("$.items[0]['sku']")).toEqual(["items", 0, "sku"]);
  expect(parseJsonPath("$['a.b']")).toEqual(["a.b"]);
  expect(parseJsonPath("items")).toBeUndefined();
  expect(parseJsonPath("$.")).toBeUndefined();
});
