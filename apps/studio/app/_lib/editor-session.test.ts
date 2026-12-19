import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";

import {
  editorSessionReducer,
  initialEditorSession,
  useEditorSession,
  type EditorSessionAction,
  type EditorSessionState,
} from "./editor-session";

type Draft = { name: string };
type Conflict = { draftVersion: number };
type Validation = { ok: boolean };

const draft = (name = "orders"): Draft => ({ name });

type Session = EditorSessionState<Draft, Conflict, Validation>;
type Action = EditorSessionAction<Draft, Conflict, Validation>;

const reduce = (state: Session, action: Action) =>
  editorSessionReducer<Draft, Conflict, Validation>(state, action);

const initial = (): Session =>
  initialEditorSession<Draft, Conflict, Validation>(draft());

const seeded = (): Session => ({
  draft: draft("edited"),
  baseline: draft("orders"),
  issues: { name: "Required" },
  conflict: { draftVersion: 3 },
  validation: { ok: false },
  saved: true,
  failure: "Conflict",
  busyKind: "save",
  issueFocusTick: 2,
  revision: 1,
});

it("starts with the draft as baseline and no feedback", () => {
  const start = draft();
  const state = initialEditorSession<Draft, Conflict, Validation>(start);
  expect(state).toEqual({
    draft: start,
    baseline: start,
    issues: {},
    conflict: undefined,
    validation: undefined,
    saved: false,
    failure: undefined,
    busyKind: undefined,
    issueFocusTick: 0,
    revision: 0,
  });
  expect(state.baseline).toBe(start);
});

it("edits the draft and clears draft-scoped feedback without touching conflict", () => {
  const before = seeded();
  const next = reduce(before, { type: "edit", draft: draft("changed") });
  expect(next).toEqual({
    ...before,
    draft: draft("changed"),
    saved: false,
    issues: {},
    validation: undefined,
    failure: undefined,
  });
  expect(next.baseline).toBe(before.baseline);
  expect(before.issues).toEqual({ name: "Required" });
});

it("marks saving with the requested busy kind and clears stale feedback", () => {
  const before = seeded();
  const saving = reduce(before, { type: "saveStarted" });
  expect(saving).toEqual({
    ...before,
    issues: {},
    validation: undefined,
    failure: undefined,
    busyKind: "save",
  });

  const validating = reduce(before, { type: "saveStarted", kind: "validate" });
  expect(validating.busyKind).toBe("validate");
});

it("records a save by replacing draft and baseline and clearing conflict", () => {
  const before = seeded();
  const next = reduce(before, { type: "saved", draft: draft("server") });
  expect(next).toEqual({
    ...before,
    draft: draft("server"),
    baseline: draft("server"),
    saved: true,
    issues: {},
    conflict: undefined,
    validation: undefined,
    failure: undefined,
    busyKind: undefined,
  });
  expect(next.draft).toBe(next.baseline);
  expect(next.revision).toBe(before.revision);
});

it("records a conflict with its field issues and requests focus only for issues", () => {
  const before = { ...initial(), busyKind: "save" as const };
  const withIssues = reduce(before, {
    type: "conflict",
    conflict: { draftVersion: 4 },
    issues: { expectedDraftVersion: "Draft is at version 4" },
    failure: "Conflict",
  });
  expect(withIssues).toEqual({
    ...before,
    conflict: { draftVersion: 4 },
    issues: { expectedDraftVersion: "Draft is at version 4" },
    failure: "Conflict",
    busyKind: undefined,
    issueFocusTick: 1,
  });

  const withoutIssues = reduce(before, {
    type: "conflict",
    conflict: { draftVersion: 4 },
    issues: {},
    failure: "Conflict",
  });
  expect(withoutIssues.issueFocusTick).toBe(0);
});

it("records a failure with optional message and issues", () => {
  const before = {
    ...initial(),
    busyKind: "save" as const,
    failure: "Old failure",
  };
  const mapped = reduce(before, {
    type: "failed",
    failure: "Invalid input",
    issues: { name: "Required" },
  });
  expect(mapped).toEqual({
    ...before,
    issues: { name: "Required" },
    failure: "Invalid input",
    busyKind: undefined,
    issueFocusTick: 1,
  });

  const local = reduce(before, {
    type: "failed",
    issues: { name: "Required" },
  });
  expect(local.failure).toBeUndefined();
  expect(local.issueFocusTick).toBe(1);

  const messageOnly = reduce(before, {
    type: "failed",
    failure: "Server unavailable",
    issues: {},
  });
  expect(messageOnly.failure).toBe("Server unavailable");
  expect(messageOnly.issueFocusTick).toBe(0);
});

it("reloads a fresh draft, bumps revision and clears stale feedback", () => {
  const before = seeded();
  const next = reduce(before, { type: "reloaded", draft: draft("reloaded") });
  expect(next).toEqual({
    ...before,
    draft: draft("reloaded"),
    baseline: draft("reloaded"),
    issues: {},
    conflict: undefined,
    validation: undefined,
    failure: undefined,
    busyKind: undefined,
    revision: 2,
  });
  expect(next.saved).toBe(true);

  const cleared = reduce(before, {
    type: "reloaded",
    draft: draft("reloaded"),
    saved: false,
  });
  expect(cleared.saved).toBe(false);
});

it("reloads without replacing the draft when only feedback changes", () => {
  const before = seeded();
  const next = reduce(before, { type: "reloaded" });
  expect(next).toEqual({
    ...before,
    issues: {},
    conflict: undefined,
    validation: undefined,
    failure: undefined,
    busyKind: undefined,
  });
  expect(next.draft).toBe(before.draft);
  expect(next.baseline).toBe(before.baseline);
  expect(next.revision).toBe(before.revision);
  expect(next.saved).toBe(true);

  const cleared = reduce(before, { type: "reloaded", saved: false });
  expect(cleared.saved).toBe(false);
  expect(cleared.draft).toBe(before.draft);
});

it("records a validation result and clears failure and busy state", () => {
  const before = {
    ...seeded(),
    validation: undefined,
    busyKind: "validate" as const,
  };
  const next = reduce(before, {
    type: "validated",
    validation: { ok: true },
  });
  expect(next).toEqual({
    ...before,
    validation: { ok: true },
    failure: undefined,
    busyKind: undefined,
  });
});

it("initializes once and dispatches through the reducer hook", () => {
  let builds = 0;
  const { result, rerender } = renderHook(() =>
    useEditorSession<Draft, Conflict, Validation>(() => {
      builds += 1;
      return draft();
    }),
  );
  expect(result.current.draft).toEqual(draft());
  expect(result.current.baseline).toBe(result.current.draft);
  expect(result.current.saved).toBe(false);

  act(() => {
    result.current.dispatch({ type: "edit", draft: draft("changed") });
  });
  expect(result.current.draft).toEqual(draft("changed"));
  expect(result.current.baseline).toEqual(draft());

  act(() => {
    result.current.dispatch({ type: "saveStarted" });
  });
  expect(result.current.busyKind).toBe("save");

  rerender();
  expect(builds).toBe(1);
});
