"use client";

import { useReducer, type Dispatch } from "react";

import type { Issues } from "./issues";

export type EditorBusyKind = "save" | "validate";

/** Shared editor session state. URL params and dialogs stay in the component. */
export type EditorSessionState<
  Draft,
  Conflict = unknown,
  Validation = unknown,
> = {
  draft: Draft;
  baseline: Draft;
  issues: Issues;
  conflict: Conflict | undefined;
  validation: Validation | undefined;
  saved: boolean;
  failure: string | undefined;
  busyKind: EditorBusyKind | undefined;
  /** Bumped when issues or a conflict should move focus to the issue summary. */
  issueFocusTick: number;
  /** Bumped when a server detail replaces the draft so child editors restart. */
  revision: number;
};

export type EditorSessionAction<
  Draft,
  Conflict = unknown,
  Validation = unknown,
> =
  | { type: "edit"; draft: Draft }
  | { type: "saveStarted"; kind?: EditorBusyKind }
  | { type: "saved"; draft: Draft }
  | { type: "conflict"; conflict: Conflict; issues: Issues; failure: string }
  | { type: "failed"; failure?: string; issues: Issues }
  | { type: "reloaded"; draft?: Draft; saved?: boolean }
  | { type: "validated"; validation: Validation };

export const initialEditorSession = <
  Draft,
  Conflict = unknown,
  Validation = unknown,
>(
  draft: Draft,
): EditorSessionState<Draft, Conflict, Validation> => ({
  draft,
  baseline: draft,
  issues: {},
  conflict: undefined,
  validation: undefined,
  saved: false,
  failure: undefined,
  busyKind: undefined,
  issueFocusTick: 0,
  revision: 0,
});

const nextFocusTick = (issues: Issues, current: number) =>
  Object.keys(issues).length > 0 ? current + 1 : current;

export function editorSessionReducer<
  Draft,
  Conflict = unknown,
  Validation = unknown,
>(
  state: EditorSessionState<Draft, Conflict, Validation>,
  action: EditorSessionAction<Draft, Conflict, Validation>,
): EditorSessionState<Draft, Conflict, Validation> {
  switch (action.type) {
    case "edit":
      return {
        ...state,
        draft: action.draft,
        saved: false,
        issues: {},
        validation: undefined,
        failure: undefined,
      };
    case "saveStarted":
      return {
        ...state,
        issues: {},
        validation: undefined,
        failure: undefined,
        busyKind: action.kind ?? "save",
      };
    case "saved":
      return {
        ...state,
        draft: action.draft,
        baseline: action.draft,
        saved: true,
        issues: {},
        conflict: undefined,
        validation: undefined,
        failure: undefined,
        busyKind: undefined,
      };
    case "conflict":
      return {
        ...state,
        conflict: action.conflict,
        issues: action.issues,
        failure: action.failure,
        busyKind: undefined,
        issueFocusTick: nextFocusTick(action.issues, state.issueFocusTick),
      };
    case "failed":
      return {
        ...state,
        issues: action.issues,
        failure: action.failure,
        busyKind: undefined,
        issueFocusTick: nextFocusTick(action.issues, state.issueFocusTick),
      };
    case "reloaded":
      return action.draft === undefined
        ? {
            ...state,
            saved: action.saved ?? state.saved,
            issues: {},
            conflict: undefined,
            validation: undefined,
            failure: undefined,
            busyKind: undefined,
          }
        : {
            ...state,
            draft: action.draft,
            baseline: action.draft,
            saved: action.saved ?? state.saved,
            issues: {},
            conflict: undefined,
            validation: undefined,
            failure: undefined,
            busyKind: undefined,
            revision: state.revision + 1,
          };
    case "validated":
      return {
        ...state,
        validation: action.validation,
        failure: undefined,
        busyKind: undefined,
      };
  }
}

export type EditorSession<
  Draft,
  Conflict = unknown,
  Validation = unknown,
> = EditorSessionState<Draft, Conflict, Validation> & {
  dispatch: Dispatch<EditorSessionAction<Draft, Conflict, Validation>>;
};

/** Keeps an editor's draft, baseline, conflict and feedback in one reducer. */
export function useEditorSession<
  Draft,
  Conflict = unknown,
  Validation = unknown,
>(init: () => Draft): EditorSession<Draft, Conflict, Validation> {
  const [state, dispatch] = useReducer(
    editorSessionReducer<Draft, Conflict, Validation>,
    init,
    (make: () => Draft) =>
      initialEditorSession<Draft, Conflict, Validation>(make()),
  );
  return { ...state, dispatch };
}
