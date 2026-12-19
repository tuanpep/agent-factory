"use client";

import { Alert, Anchor, Button, Group, Stack, Text } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useMemo, type FormEvent, type KeyboardEvent } from "react";

import { EditorPage } from "@/app/_components/editor-page";
import { FieldIssueSummary } from "@/app/_components/field-issue-summary";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import type { EditorBusyKind } from "@/app/_lib/editor-session";
import type { Issues } from "@/app/_lib/issues";
import type { ToolboxTab } from "../../_lib/tabs";
import {
  toolboxFieldLabels,
  type ExpectedVersions,
  type SourceDraft,
  type ToolboxDraft,
} from "../../_lib/toolbox-form";
import { ToolboxEditorMeta } from "./toolbox-editor-meta";
import {
  DeleteConfirmModal,
  ReloadConfirmModal,
  ToolboxConflictAlert,
} from "./toolbox-editor-overlays";
import { ToolboxEditorTabs } from "./toolbox-editor-tabs";
import { ValidationAlert } from "./validation-alert";

export const ISSUE_SUMMARY_ID = "field-issues";

export type ToolboxEditorLayoutProps = {
  tab: ToolboxTab;
  draft: ToolboxDraft;
  issues: Issues;
  conflict?: Toolbox.Conflict;
  validation?: Toolbox.Validation;
  secretNames: string[];
  detail?: Toolbox.Detail;
  expected: ExpectedVersions;
  revision: number;
  selectedOperation?: string;
  dirty: boolean;
  saved: boolean;
  failure?: string;
  busyKind?: EditorBusyKind;
  canManage: boolean;
  isNew: boolean;
  pending: boolean;
  deleting: boolean;
  deleteError?: string;
  reloadOpen: boolean;
  deleteOpen: boolean;
  user: Auth.User;
  onTabChange: (next: string) => void;
  onDraftChange: (next: ToolboxDraft) => void;
  onSourcesChange: (sources: SourceDraft[]) => void;
  onOperationSelect: (value: string | undefined) => void;
  onImported: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onNavigate?: (event: { preventDefault: () => void }) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void;
  onValidate: () => void;
  onOpenDelete: () => void;
  onDelete: () => Promise<boolean>;
  onOpenReload: () => void;
  onCloseReload: () => void;
  onReloadConfirm: () => boolean;
  onCloseDelete: () => void;
};

/** Editor chrome for a toolbox draft: header, notices, section tabs, action bar and dialogs. */
export function ToolboxEditorLayout({
  tab,
  draft,
  issues,
  conflict,
  validation,
  secretNames,
  detail,
  expected,
  revision,
  selectedOperation,
  dirty,
  saved,
  failure,
  busyKind,
  canManage,
  isNew,
  pending,
  deleting,
  deleteError,
  reloadOpen,
  deleteOpen,
  user,
  onTabChange,
  onDraftChange,
  onSourcesChange,
  onOperationSelect,
  onImported,
  onConflict,
  onDetailChange,
  onReviewChange,
  onNavigate,
  onSubmit,
  onKeyDown,
  onValidate,
  onOpenDelete,
  onDelete,
  onOpenReload,
  onCloseReload,
  onReloadConfirm,
  onCloseDelete,
}: ToolboxEditorLayoutProps) {
  const t = useTranslations("Toolboxes");
  const tEditor = useTranslations("Toolboxes.editor");
  const tActions = useTranslations("Toolboxes.actions");
  const labels = useMemo(
    () => toolboxFieldLabels(draft.sources, t),
    [draft.sources, t],
  );
  const panelRevision = `${
    detail ? `${detail.id}:${detail.draftVersion}:${detail.draftHash}` : "new"
  }:${revision}`;
  const saveState: SaveState =
    pending && busyKind === "save"
      ? "saving"
      : failure
        ? "error"
        : dirty
          ? "dirty"
          : saved
            ? "saved"
            : "clean";

  return (
    <EditorPage
      width="toolbox"
      title={
        draft.name.trim() ||
        (detail ? tEditor("untitled") : tEditor("newTitle"))
      }
      breadcrumbs={
        <Anchor
          component={Link}
          href="/toolboxes"
          size="sm"
          onNavigate={onNavigate}
        >
          {tEditor("breadcrumb")}
        </Anchor>
      }
      meta={
        detail ? (
          <ToolboxEditorMeta detail={detail} enabled={draft.enabled} />
        ) : undefined
      }
      actions={
        detail && canManage ? (
          <Button
            variant="subtle"
            color="red"
            leftSection={<IconTrash size={16} aria-hidden />}
            onClick={onOpenDelete}
            disabled={pending || deleting}
          >
            {tActions("delete")}
          </Button>
        ) : undefined
      }
    >
      <form onSubmit={onSubmit} onKeyDown={onKeyDown} noValidate>
        <Stack gap="xl">
          {conflict && (
            <ToolboxConflictAlert conflict={conflict} onReload={onOpenReload} />
          )}
          {detail && !canManage && (
            <Alert color="yellow" title={tEditor("readOnlyTitle")}>
              <Text size="sm">{tEditor("ownerHint")}</Text>
            </Alert>
          )}
          <FieldIssueSummary
            issues={issues}
            labels={labels}
            id={ISSUE_SUMMARY_ID}
          />
          {validation && (
            <ValidationAlert validation={validation} labels={labels} />
          )}
          <ToolboxEditorTabs
            tab={tab}
            onTabChange={onTabChange}
            draft={draft}
            issues={issues}
            validation={validation}
            labels={labels}
            canManage={canManage}
            isNew={isNew}
            secretNames={secretNames}
            detail={detail}
            expected={expected}
            revision={panelRevision}
            dirty={dirty}
            selectedOperation={selectedOperation}
            busy={pending || deleting}
            user={user}
            onDraftChange={onDraftChange}
            onSourcesChange={onSourcesChange}
            onOperationSelect={onOperationSelect}
            onImported={onImported}
            onConflict={onConflict}
            onDetailChange={onDetailChange}
            onReviewChange={onReviewChange}
            onNavigate={onNavigate}
          />
          <StickyActionBar>
            <SaveStatus state={saveState} error={failure} />
            <Group gap="sm" wrap="wrap">
              <Button
                type="button"
                variant="default"
                onClick={onValidate}
                disabled={!detail || !canManage || pending || deleting}
                loading={pending && busyKind === "validate"}
                title={
                  !detail
                    ? tEditor("validateNeedsSave")
                    : !canManage
                      ? tEditor("ownerHint")
                      : undefined
                }
              >
                {tActions("validate")}
              </Button>
              <Button
                type="submit"
                disabled={
                  !canManage || pending || deleting || (!isNew && !dirty)
                }
                loading={pending && busyKind === "save"}
              >
                {tActions("saveDraft")}
              </Button>
            </Group>
          </StickyActionBar>
        </Stack>
      </form>
      <ReloadConfirmModal
        opened={reloadOpen}
        onClose={onCloseReload}
        onConfirm={onReloadConfirm}
      />
      <DeleteConfirmModal
        opened={deleteOpen}
        onClose={onCloseDelete}
        onConfirm={onDelete}
        pending={deleting}
        name={detail?.spec.name ?? ""}
        error={deleteError}
      />
    </EditorPage>
  );
}
