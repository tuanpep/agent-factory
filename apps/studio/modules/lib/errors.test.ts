import { Client } from "@xone/contracts/client";
import { expect, it } from "vitest";

import {
  conflictOf,
  errorIssues,
  errorMessage,
  fieldsOf,
  isConflict,
  isNotFound,
  isUnauthorized,
  mapError,
  statusOf,
} from "./errors";

it("maps Client.Error fields, status, message and current state once", () => {
  const current = { draftVersion: 3, publishedVersion: 2 };
  const cause = new Client.Error(
    409,
    "Conflict on save",
    [
      {
        path: ["sources", 0, "operations", 1, "path"],
        message: "Path must start with /",
      },
      { path: ["expectedDraftVersion"], message: "Draft is at version 3" },
    ],
    current,
  );
  expect(mapError(cause)).toEqual({
    status: 409,
    message: "Conflict on save",
    issues: {
      "sources.0.operations.1.path": "Path must start with /",
      expectedDraftVersion: "Draft is at version 3",
    },
    current,
  });
  expect(conflictOf(cause)).toEqual({
    fields: cause.fields,
    issues: {
      "sources.0.operations.1.path": "Path must start with /",
      expectedDraftVersion: "Draft is at version 3",
    },
    current,
  });
  expect(isConflict(cause)).toBe(true);
  expect(isUnauthorized(cause)).toBe(false);
  expect(isNotFound(cause)).toBe(false);
  expect(statusOf(cause)).toBe(409);
});

it("recognizes status helpers without a Client.Error instance", () => {
  expect(isUnauthorized({ status: 401 })).toBe(true);
  expect(isNotFound({ status: 404 })).toBe(true);
  expect(isConflict(new Error("nope"))).toBe(false);
  expect(statusOf(undefined)).toBeUndefined();
  expect(errorMessage({ status: 400, message: "Bad body" })).toBe("Bad body");
  expect(errorMessage("plain")).toBe("plain");
});

it("returns mapped issues only for valid field errors and omits empty state", () => {
  const cause = new Client.Error(400, "Invalid", [
    { path: ["name"], message: "Required" },
  ]);
  expect(errorIssues(cause)).toEqual({ name: "Required" });
  expect(mapError(cause)).toEqual({
    status: 400,
    message: "Invalid",
    issues: { name: "Required" },
  });
  expect(conflictOf(cause)).toBeUndefined();
  expect(
    fieldsOf({
      fields: [
        { path: ["ok", 1], message: "valid" },
        { path: ["bad", Symbol("no")], message: "invalid path" },
        { path: "not-an-array", message: "invalid" },
        null,
      ],
    }),
  ).toEqual([{ path: ["ok", 1], message: "valid" }]);
});

it("maps a plain network failure without status or issues", () => {
  expect(mapError(new Error("offline"))).toEqual({
    message: "offline",
    issues: {},
  });
});
