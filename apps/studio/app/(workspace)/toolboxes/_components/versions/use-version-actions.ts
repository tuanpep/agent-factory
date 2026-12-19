"use client";

import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useState } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import {
  approveToolboxReview,
  fetchToolboxVersion,
  publishToolbox,
  rejectToolboxReview,
  rollbackToolbox,
  submitToolboxReview,
} from "../../_lib/queries";
import {
  conflictFromFailure,
  decideReviewInput,
  publishInput,
  rollbackInput,
  submitReviewInput,
} from "../../_lib/review";
import type { ExpectedVersions } from "../../_lib/toolbox-form";

type VersionActionsInput = {
  toolboxID: string;
  review: ToolboxReview.Record | null;
  expected: ExpectedVersions;
  busy: boolean;
  selectedVersion: number | undefined;
  selectedVersionData: Toolbox.VersionDetail | undefined;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
};

export function useVersionActions({
  toolboxID,
  review,
  expected,
  busy,
  selectedVersion,
  selectedVersionData,
  onDetailChange,
  onReviewChange,
  onConflict,
}: VersionActionsInput) {
  const publishAction = useAction();
  const submitAction = useAction();
  const approveAction = useAction();
  const rejectAction = useAction();
  const rollbackAction = useAction();

  const [publishNote, setPublishNote] = useState("");
  const [submitNote, setSubmitNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [reviewIssues, setReviewIssues] = useState<Issues>({});
  const [reviewError, setReviewError] = useState<string>();
  const [versionError, setVersionError] = useState<string>();
  const [rollbackTarget, setRollbackTarget] = useState<Toolbox.VersionDetail>();
  const [preparingRollback, setPreparingRollback] = useState<number>();
  const [rollbackError, setRollbackError] = useState<string>();
  const [decisionTarget, setDecisionTarget] = useState<"approve" | "reject">();

  const blocked =
    busy ||
    publishAction.pending ||
    submitAction.pending ||
    approveAction.pending ||
    rejectAction.pending ||
    rollbackAction.pending ||
    preparingRollback !== undefined;

  function handleActionFailure(cause: unknown) {
    const conflict = conflictFromFailure(cause);
    if (conflict) {
      setReviewIssues({});
      setReviewError(undefined);
      onConflict(conflict);
      return;
    }
    const mapped = mapError(cause);
    setReviewIssues(mapped.issues);
    setReviewError(mapped.message);
  }

  function applyLocalIssues(issues: Issues, anchor?: string) {
    setReviewIssues(issues);
    const messages = Object.values(issues);
    setReviewError(issues.note ? undefined : messages.join(" "));
    if (issues.note && anchor) {
      document.getElementById(anchor)?.focus();
    }
  }

  async function handlePublish() {
    const found = publishInput(publishNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("publishNote"));
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    const done = await publishAction.runDetailed(() =>
      publishToolbox(toolboxID, found.input),
    );
    if ("failure" in done) {
      handleActionFailure(done.failure);
      return;
    }
    setPublishNote("");
    onDetailChange(done.value);
  }

  async function handleSubmit() {
    const found = submitReviewInput(submitNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("submitNote"));
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    const done = await submitAction.runDetailed(() =>
      submitToolboxReview(toolboxID, found.input),
    );
    if ("failure" in done) {
      handleActionFailure(done.failure);
      return;
    }
    setSubmitNote("");
    onReviewChange(done.value);
  }

  function openDecision(kind: "approve" | "reject") {
    const found = decideReviewInput(decisionNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("decisionNote"));
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    setDecisionTarget(kind);
  }

  function handleDecisionFailure(cause: unknown): boolean {
    const conflict = conflictFromFailure(cause);
    if (conflict) {
      setReviewIssues({});
      setReviewError(undefined);
      onConflict(conflict);
      return true;
    }
    handleActionFailure(cause);
    return false;
  }

  async function handleDecision(): Promise<boolean> {
    if (!review || !decisionTarget) return true;
    const kind = decisionTarget;
    const found = decideReviewInput(decisionNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("decisionNote"));
      return false;
    }
    setReviewIssues({});
    setReviewError(undefined);
    if (kind === "approve") {
      const done = await approveAction.runDetailed(() =>
        approveToolboxReview(toolboxID, review.id, found.input),
      );
      if ("failure" in done) return handleDecisionFailure(done.failure);
      setDecisionNote("");
      onDetailChange(done.value);
      return true;
    }
    const done = await rejectAction.runDetailed(() =>
      rejectToolboxReview(toolboxID, review.id, found.input),
    );
    if ("failure" in done) return handleDecisionFailure(done.failure);
    setDecisionNote("");
    onReviewChange(done.value);
    return true;
  }

  async function openRollback(version: number) {
    setVersionError(undefined);
    setRollbackError(undefined);
    const loaded =
      selectedVersion === version ? selectedVersionData : undefined;
    if (loaded !== undefined && loaded.version === version) {
      setRollbackTarget(loaded);
      return;
    }
    setPreparingRollback(version);
    try {
      setRollbackTarget(await fetchToolboxVersion(toolboxID, version));
    } catch (cause) {
      const conflict = conflictFromFailure(cause);
      if (conflict) onConflict(conflict);
      else setVersionError(mapError(cause).message);
    } finally {
      setPreparingRollback(undefined);
    }
  }

  async function handleRollback(): Promise<boolean> {
    if (!rollbackTarget) return true;
    const found = rollbackInput(rollbackTarget.version, expected);
    if ("issues" in found) {
      setRollbackError(Object.values(found.issues).join(" "));
      return false;
    }
    const done = await rollbackAction.runDetailed(() =>
      rollbackToolbox(toolboxID, found.input),
    );
    if ("failure" in done) {
      const conflict = conflictFromFailure(done.failure);
      if (conflict) {
        setRollbackError(undefined);
        onConflict(conflict);
        return true;
      }
      setRollbackError(mapError(done.failure).message);
      return false;
    }
    setRollbackError(undefined);
    onDetailChange(done.value);
    return true;
  }

  function closeRollback() {
    setRollbackTarget(undefined);
    setRollbackError(undefined);
  }

  return {
    publishNote,
    setPublishNote,
    submitNote,
    setSubmitNote,
    decisionNote,
    setDecisionNote,
    reviewIssues,
    reviewError,
    versionError,
    decisionTarget,
    setDecisionTarget,
    rollbackTarget,
    preparingRollback,
    rollbackError,
    publishPending: publishAction.pending,
    submitPending: submitAction.pending,
    approvePending: approveAction.pending,
    rejectPending: rejectAction.pending,
    rollbackPending: rollbackAction.pending,
    blocked,
    handlePublish,
    handleSubmit,
    openDecision,
    handleDecision,
    openRollback,
    handleRollback,
    closeRollback,
  };
}

export type VersionActions = ReturnType<typeof useVersionActions>;
