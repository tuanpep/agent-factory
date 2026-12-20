import { expect, test } from "bun:test"

import type { Toolbox } from "@xone/contracts/toolbox"
import type { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

import { TestCase } from "../src/test-case"

function result(overrides: Partial<Toolbox.TestResult> = {}): Toolbox.TestResult {
  return {
    passed: true,
    confirmationRequired: false,
    operation: "get_order",
    request: { method: "GET", url: "https://api.example.com/orders/1", headers: {} },
    output: "{}",
    ...overrides,
  }
}

function testCase(expectation: ToolboxManifest.Test["expect"] = {}): ToolboxManifest.Test {
  return {
    operation: "get_order",
    arguments: {},
    expect: { ...expectation },
  }
}

test("evaluates read-only success and skips confirmation-required tests", () => {
  expect(TestCase.evaluate(testCase({ status: "2xx" }), result())).toMatchObject({ passed: true, skipped: false })
  expect(
    TestCase.evaluate(testCase(), result({ confirmationRequired: true, confirmationToken: "preview" })),
  ).toMatchObject({ passed: true, skipped: true })
})

test("checks status classes and reports failures", () => {
  const failed = result({ passed: false, error: "Request failed with status 404 Not Found" })
  expect(TestCase.evaluate(testCase({ status: "2xx" }), failed)).toMatchObject({
    passed: false,
    message: expect.stringContaining("got 404"),
  })
  expect(TestCase.evaluate(testCase({ status: "404" }), failed)).toMatchObject({ passed: true, skipped: false })
  expect(TestCase.evaluate(testCase(), failed)).toMatchObject({
    passed: false,
    message: expect.stringContaining("404"),
  })
})

test("refuses assertions the server test result cannot verify", () => {
  expect(TestCase.evaluate(testCase({ status: 200 }), result())).toMatchObject({
    passed: false,
    message: expect.stringContaining("exact 2xx"),
  })
  expect(TestCase.evaluate(testCase({ matchesOutputSchema: true }), result())).toMatchObject({
    passed: false,
    message: expect.stringContaining("matchesOutputSchema"),
  })
})
