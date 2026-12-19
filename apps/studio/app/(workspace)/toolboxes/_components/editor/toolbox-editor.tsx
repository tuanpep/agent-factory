"use client";

import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import { useEditorSession } from "@/app/_lib/editor-session";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { toIssues } from "@/app/_lib/issues";
import { canManageToolbox } from "@/app/_lib/roles";
import { useAction } from "@/app/_lib/use-request";
import {
  createToolbox,
  refreshToolboxData,
  removeToolbox,
  updateToolbox,
  useSecretList,
  validateToolbox,
} from "../../_lib/queries";
import {
  afterDraftSave,
  afterPublishedChange,
  conflictFromFailure,
  emptyDraft,
  toDraft,
  toInput,
  type ExpectedVersions,
  type SourceDraft,
  type ToolboxDraft,
} from "../../_lib/toolbox-form";
import { ISSUE_SUMMARY_ID, ToolboxEditorLayout } from "./toolbox-editor-layout";
import { useToolboxEditorRoute } from "./use-toolbox-editor-route";

export function ToolboxEditor({ detail }: { detail?: Toolbox.Detail }) {
  const tEditor = useTranslations("Toolboxes.editor");
  const { user } = useAuth();
  const router = useRouter();
  const { tab, selectedOperation, changeTab, changeOperationSelection } =
    useToolboxEditorRoute();

  const {
    draft,
    baseline,
    issues,
    conflict,
    validation,
    saved,
    failure,
    busyKind,
    issueFocusTick,
    revision,
    dispatch,
  } = useEditorSession<ToolboxDraft, Toolbox.Conflict, Toolbox.Validation>(
    () => (detail ? toDraft(detail.spec) : emptyDraft()),
  );
  const [loaded, setLoaded] = useState<Toolbox.Detail | undefined>(detail);
  const [expected, setExpected] = useState<ExpectedVersions>(() => ({
    draftVersion: detail?.draftVersion,
    publishedVersion: detail?.publishedVersion ?? null,
  }));
  const [reloadOpen, setReloadOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const { pending, runDetailed } = useAction();
  const deleteAction = useAction();
  const secrets = useSecretList();

  const secretNames = useMemo(
    () => (secrets.data ?? []).map((item) => item.name).sort(),
    [secrets.data],
  );
  const canManage =
    loaded === undefined ? true : canManageToolbox(user, loaded.ownerID);
  const isNew = loaded === undefined;
  const guard = useDirtyGuard(draft, baseline, { disabled: !canManage });

  useEffect(() => {
    if (issueFocusTick === 0 || Object.keys(issues).length === 0) return;
    document.getElementById(ISSUE_SUMMARY_ID)?.focus();
  }, [issueFocusTick, issues]);

  function applyDraft(next: ToolboxDraft) {
    dispatch({ type: "edit", draft: next });
  }

  function changeSources(sources: SourceDraft[]) {
    applyDraft({ ...draft, sources });
  }

  function applyImportedDetail(updated: Toolbox.Detail) {
    setLoaded(updated);
    dispatch({ type: "reloaded", draft: toDraft(updated.spec), saved: true });
    setExpected((current) => afterDraftSave(current, updated));
  }

  function showConflict(parsed: Toolbox.Conflict) {
    dispatch({
      type: "conflict",
      conflict: parsed,
      issues: toIssues(parsed.fields),
      failure: tEditor("conflict.title"),
    });
  }

  function showFailure(cause: unknown) {
    const parsed = conflictFromFailure(cause);
    if (parsed) {
      dispatch({
        type: "conflict",
        conflict: parsed,
        issues: toIssues(parsed.fields),
        failure: errorMessage(cause),
      });
      return;
    }
    const mapped = mapError(cause);
    dispatch({
      type: "failed",
      failure: mapped.message,
      issues: mapped.issues,
    });
  }

  async function handleSave() {
    if (!canManage || pending || deleteAction.pending) return;
    const found = toInput(draft);
    if ("issues" in found) {
      dispatch({ type: "failed", issues: found.issues });
      return;
    }
    dispatch({ type: "saveStarted" });
    const done = await runDetailed(() =>
      loaded
        ? updateToolbox(loaded.id, {
            ...found.input,
            expectedDraftVersion: expected.draftVersion,
          })
        : createToolbox(found.input),
    );
    if ("failure" in done) {
      showFailure(done.failure);
      return;
    }
    dispatch({ type: "saved", draft });
    if (loaded) {
      setLoaded(done.value);
      setExpected((current) => afterDraftSave(current, done.value));
      return;
    }
    router.push(`/toolboxes/${done.value.id}`);
  }

  async function handleValidate() {
    if (!loaded || !canManage || pending || deleteAction.pending) return;
    let target = loaded;
    if (guard.dirty) {
      const found = toInput(draft);
      if ("issues" in found) {
        dispatch({ type: "failed", issues: found.issues });
        return;
      }
      dispatch({ type: "saveStarted", kind: "validate" });
      const savedResult = await runDetailed(() =>
        updateToolbox(loaded.id, {
          ...found.input,
          expectedDraftVersion: expected.draftVersion,
        }),
      );
      if ("failure" in savedResult) {
        showFailure(savedResult.failure);
        return;
      }
      target = savedResult.value;
      setLoaded(target);
      setExpected((current) => afterDraftSave(current, target));
      dispatch({ type: "saved", draft });
    } else {
      dispatch({ type: "saveStarted", kind: "validate" });
    }
    const result = await runDetailed(() => validateToolbox(target.id));
    if ("failure" in result) {
      showFailure(result.failure);
      return;
    }
    dispatch({ type: "validated", validation: result.value });
  }

  function applyReviewDetail(updated: Toolbox.Detail) {
    setLoaded(updated);
    if (guard.dirty) dispatch({ type: "reloaded" });
    else dispatch({ type: "reloaded", draft: toDraft(updated.spec) });
    setExpected((current) => afterPublishedChange(current, updated));
  }

  function applyReviewRecord(record: ToolboxReview.Record) {
    setLoaded((current) =>
      current
        ? { ...current, reviewState: record.state, review: record }
        : current,
    );
    dispatch({ type: "reloaded" });
  }

  function reloadFromConflict(current: Toolbox.Detail) {
    setLoaded(current);
    dispatch({ type: "reloaded", draft: toDraft(current.spec), saved: false });
    setExpected({
      draftVersion: current.draftVersion,
      publishedVersion: current.publishedVersion,
    });
    refreshToolboxData();
  }

  async function handleDelete() {
    if (!loaded || !canManage) return false;
    setDeleteError(undefined);
    const done = await deleteAction.runDetailed(() => removeToolbox(loaded.id));
    if ("failure" in done) {
      setDeleteError(errorMessage(done.failure));
      return false;
    }
    dispatch({ type: "saved", draft });
    router.push("/toolboxes");
    return true;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void handleSave();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void handleSave();
    }
  }

  return (
    <ToolboxEditorLayout
      tab={tab}
      draft={draft}
      issues={issues}
      conflict={conflict}
      validation={validation}
      secretNames={secretNames}
      detail={loaded}
      expected={expected}
      revision={revision}
      selectedOperation={selectedOperation}
      dirty={guard.dirty}
      saved={saved}
      failure={failure}
      busyKind={busyKind}
      canManage={canManage}
      isNew={isNew}
      pending={pending}
      deleting={deleteAction.pending}
      deleteError={deleteError}
      reloadOpen={reloadOpen}
      deleteOpen={deleteOpen}
      user={user}
      onTabChange={changeTab}
      onDraftChange={applyDraft}
      onSourcesChange={changeSources}
      onOperationSelect={changeOperationSelection}
      onImported={applyImportedDetail}
      onConflict={showConflict}
      onDetailChange={applyReviewDetail}
      onReviewChange={applyReviewRecord}
      onNavigate={guard.onNavigate}
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      onValidate={() => void handleValidate()}
      onOpenDelete={() => {
        setDeleteError(undefined);
        setDeleteOpen(true);
      }}
      onDelete={handleDelete}
      onOpenReload={() => setReloadOpen(true)}
      onCloseReload={() => setReloadOpen(false)}
      onReloadConfirm={() => {
        if (conflict) reloadFromConflict(conflict.current);
        return true;
      }}
      onCloseDelete={() => setDeleteOpen(false)}
    />
  );
}
