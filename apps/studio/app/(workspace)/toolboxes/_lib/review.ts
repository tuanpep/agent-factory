import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";

import { type Issues, toIssues } from "@/app/_lib/issues";

export { conflictFromFailure } from "./toolbox-form";
export {
  canApprove,
  canDirectPublish,
  canManageToolbox,
  canRollback,
  canSubmit,
  isAdmin,
  ownsToolbox,
  type RoleUser,
  type ToolboxOwner,
  type ToolboxReviewState,
} from "@/app/_lib/roles";

/** Badge colour for a toolbox review state, mirroring the shared status palette. */
export function reviewStateColor(
  state: ToolboxReview.State | null | undefined,
): "green" | "red" | "yellow" | "gray" {
  switch (state) {
    case "approved":
      return "green";
    case "rejected":
      return "red";
    case "pending":
      return "yellow";
    default:
      return "gray";
  }
}

export type ReviewExpectation = {
  draftVersion?: number;
  publishedVersion?: number | null;
};

function noteField(note: string): { note?: string } {
  const trimmed = note.trim();
  return trimmed ? { note: trimmed } : {};
}

function expectationFields(expected: ReviewExpectation) {
  return {
    ...(expected.draftVersion === undefined
      ? {}
      : { expectedDraftVersion: expected.draftVersion }),
    ...(expected.publishedVersion === undefined
      ? {}
      : { expectedPublishedVersion: expected.publishedVersion }),
  };
}

export function submitReviewInput(
  note: string,
  expected: ReviewExpectation,
): { input: ToolboxReview.SubmitInput } | { issues: Issues } {
  const parsed = ToolboxReview.SubmitInput.safeParse({
    ...noteField(note),
    ...expectationFields(expected),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function decideReviewInput(
  note: string,
  expected: ReviewExpectation,
): { input: ToolboxReview.DecideInput } | { issues: Issues } {
  const parsed = ToolboxReview.DecideInput.safeParse({
    ...noteField(note),
    ...expectationFields(expected),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** Queue decisions compare against the reviewed draft version and leave published unset. */
export function queueDecisionInput(
  review: Pick<ToolboxReview.Record, "version">,
  note: string,
): { input: ToolboxReview.DecideInput } | { issues: Issues } {
  return decideReviewInput(note, { draftVersion: review.version });
}

export function publishInput(
  note: string,
  expected: ReviewExpectation,
): { input: Toolbox.PublishInput } | { issues: Issues } {
  const parsed = Toolbox.PublishInput.safeParse({
    ...noteField(note),
    ...expectationFields(expected),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function rollbackInput(
  version: number,
  expected: ReviewExpectation,
): { input: Toolbox.RollbackInput } | { issues: Issues } {
  const parsed = Toolbox.RollbackInput.safeParse({
    version,
    ...expectationFields(expected),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
