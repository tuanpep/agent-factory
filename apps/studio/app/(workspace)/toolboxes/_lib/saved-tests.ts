import { Toolbox } from "@xone/contracts/toolbox";
import { z } from "zod";

import { stableJson } from "./change-requests";

const AssertionsSchema = z.array(Toolbox.Assertion);

export function emptyTestCase(operation: string): Toolbox.TestCase {
  return { operation, arguments: {}, assertions: [{ status: "2xx" }] };
}

export function argumentsText(testCase: Toolbox.TestCase): string {
  return JSON.stringify(testCase.arguments, null, 2);
}

export function assertionsText(testCase: Toolbox.TestCase): string {
  return JSON.stringify(testCase.assertions, null, 2);
}

export function parseArgumentsJson(
  text: string,
): { arguments: Record<string, unknown> } | { error: "invalid" } {
  if (!text.trim()) return { arguments: {} };
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { error: "invalid" };
    }
    return { arguments: value as Record<string, unknown> };
  } catch {
    return { error: "invalid" };
  }
}

export function parseAssertionsJson(
  text: string,
): { assertions: Toolbox.Assertion[] } | { error: "invalid" } {
  if (!text.trim()) return { assertions: [] };
  try {
    const parsed = AssertionsSchema.safeParse(JSON.parse(text));
    return parsed.success ? { assertions: parsed.data } : { error: "invalid" };
  } catch {
    return { error: "invalid" };
  }
}

export type AssertionEvaluation = {
  passed: boolean;
  failures: string[];
};

function statusCodeOf(result: Toolbox.TestResult): number | undefined {
  if (result.error !== undefined) {
    const match = /status (\d{3})/.exec(result.error);
    if (match?.[1]) return Number(match[1]);
  }
  if (result.passed) return 200;
  return undefined;
}

function statusClassOf(result: Toolbox.TestResult): string | undefined {
  const code = statusCodeOf(result);
  if (code !== undefined) return `${Math.floor(code / 100)}xx`;
  return undefined;
}

function isHttpStatusFailure(result: Toolbox.TestResult): boolean {
  return result.error !== undefined && /status \d{3}/.test(result.error);
}

/**
 * Evaluates one saved test case against a live draft test result. Mirrors the
 * check runner: a non-2xx HTTP response is only a failure when the case has no
 * status assertion, so cases that expect 4xx/5xx pass on the asserted status.
 */
export function evaluateCaseResult(
  testCase: Pick<Toolbox.TestCase, "assertions">,
  result: Toolbox.TestResult,
): AssertionEvaluation {
  const failures: string[] = [];
  const expectsStatus = testCase.assertions.some(
    (assertion) => assertion.status !== undefined,
  );
  if (
    result.error !== undefined &&
    !(expectsStatus && isHttpStatusFailure(result))
  ) {
    failures.push(result.error);
  }
  failures.push(...evaluateAssertions(testCase.assertions, result).failures);
  return { passed: failures.length === 0, failures };
}

/** Evaluates saved assertions against a live draft test result, mirroring check-runner rules. */
export function evaluateAssertions(
  assertions: readonly Toolbox.Assertion[],
  result: Toolbox.TestResult,
): AssertionEvaluation {
  const failures: string[] = [];
  assertions.forEach((assertion, index) => {
    const label = `Assertion ${index + 1}`;
    if (assertion.status !== undefined) {
      const code = statusCodeOf(result);
      const actual = statusClassOf(result);
      if (typeof assertion.status === "number") {
        if (code === undefined) {
          failures.push(`${label}: no response status was recorded.`);
        } else if (code !== assertion.status) {
          failures.push(
            `${label}: expected status ${assertion.status}, received ${code}.`,
          );
        }
      } else if (actual === undefined) {
        failures.push(`${label}: no response status was recorded.`);
      } else if (actual !== assertion.status) {
        failures.push(
          `${label}: expected status ${assertion.status}, received ${actual}.`,
        );
      }
    }
    if (assertion.matchesOutputSchema === true) {
      failures.push(`${label}: the operation has no output schema to match.`);
    }
    if (assertion.path !== undefined) {
      const tokens = parseJsonPath(assertion.path);
      if (!tokens) {
        failures.push(
          `${label}: '${assertion.path}' is not a valid JSON path.`,
        );
        return;
      }
      const parsed = parseOutput(result.output);
      if (!parsed.ok) {
        failures.push(
          `${label}: output was not JSON, so path '${assertion.path}' could not be read.`,
        );
        return;
      }
      const found = readPath(parsed.value, tokens);
      if (assertion.exists !== undefined && found.found !== assertion.exists) {
        failures.push(
          assertion.exists
            ? `${label}: expected path '${assertion.path}' to exist.`
            : `${label}: expected path '${assertion.path}' not to exist.`,
        );
      }
      if (assertion.equals !== undefined) {
        if (!found.found) {
          failures.push(
            `${label}: expected path '${assertion.path}' to equal ${JSON.stringify(assertion.equals)}, but it does not exist.`,
          );
        } else if (stableJson(found.value) !== stableJson(assertion.equals)) {
          failures.push(
            `${label}: expected path '${assertion.path}' to equal ${JSON.stringify(assertion.equals)}, received ${JSON.stringify(found.value)}.`,
          );
        }
      }
    }
  });
  return { passed: failures.length === 0, failures };
}

function parseOutput(
  output: string | undefined,
): { ok: true; value: unknown } | { ok: false } {
  if (!output?.trim()) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(output) };
  } catch {
    return { ok: false };
  }
}

type PathToken = string | number;

export function parseJsonPath(path: string): PathToken[] | undefined {
  if (!path.startsWith("$")) return undefined;
  const tokens: PathToken[] = [];
  let index = 1;
  while (index < path.length) {
    const char = path[index];
    if (char === ".") {
      index++;
      const start = index;
      while (
        index < path.length &&
        path[index] !== "." &&
        path[index] !== "["
      ) {
        index++;
      }
      if (index === start) return undefined;
      tokens.push(path.slice(start, index));
      continue;
    }
    if (char === "[") {
      index++;
      const quote = path[index];
      if (quote === "'" || quote === '"') {
        index++;
        let name = "";
        while (index < path.length && path[index] !== quote) {
          if (path[index] === "\\" && index + 1 < path.length) index++;
          name += path[index];
          index++;
        }
        if (path[index] !== quote) return undefined;
        index++;
        if (path[index] !== "]") return undefined;
        index++;
        tokens.push(name);
        continue;
      }
      const start = index;
      while (index < path.length && path[index] !== "]") index++;
      const raw = path.slice(start, index);
      if (!/^\d+$/.test(raw)) return undefined;
      index++;
      tokens.push(Number(raw));
      continue;
    }
    return undefined;
  }
  return tokens;
}

function readPath(
  value: unknown,
  tokens: readonly PathToken[],
): { found: boolean; value: unknown } {
  let current = value;
  for (const token of tokens) {
    if (typeof token === "number") {
      if (!Array.isArray(current) || token >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[token];
      continue;
    }
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return { found: false, value: undefined };
    }
    if (!Object.prototype.hasOwnProperty.call(current, token)) {
      return { found: false, value: undefined };
    }
    current = (current as Record<string, unknown>)[token];
  }
  return { found: true, value: current };
}
