"use client";

import {
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Stack,
  Text,
} from "@mantine/core";
import { Registry } from "@xone/contracts/registry";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import { EditorGrid, EditorPage } from "@/app/_components/editor-page";
import {
  FieldIssueSummary,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import { useEditorSession } from "@/app/_lib/editor-session";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import { invalidateEvent } from "@/app/_lib/keys";
import { useAction } from "@/app/_lib/use-request";
import {
  emptyDraft,
  isLegacyStdio,
  patchCommonFields,
  toDraft,
  toInput,
  type CommonFields,
  type RegistryDraft,
} from "../_lib/item-form";
import { McpSection } from "./mcp-section";
import {
  BasicsSection,
  PolicySection,
  PromptFields,
  SkillFields,
  UsageSection,
} from "./registry-sections";
import { SkillFilesSection } from "./skill-files-section";

type RegistryConflict = {
  message: string;
  current?: Registry.Item;
};

export type RegistryEditorProps = {
  kind?: Registry.Kind;
  detail?: Registry.Item;
  usage?: Registry.Usage;
  usageError?: string;
  onUsageRetry?: () => void;
  readOnly?: boolean;
  onReload?: () => void;
};

/** Controlled registry item editor for policies, skills, MCP servers and prompt blocks. */
export function RegistryEditor({
  kind,
  detail,
  usage,
  usageError,
  onUsageRetry,
  readOnly = false,
  onReload,
}: RegistryEditorProps) {
  const t = useTranslations("Registry");
  const tCommon = useTranslations("Common");
  const tRules = useTranslations("Rules");
  const router = useRouter();
  const id = detail?.id;
  const legacy = isLegacyStdio(detail);
  const {
    draft,
    baseline,
    issues,
    conflict,
    saved,
    failure: saveError,
    issueFocusTick,
    dispatch,
  } = useEditorSession<RegistryDraft, RegistryConflict>(() =>
    detail ? toDraft(detail) : emptyDraft(kind ?? "policy"),
  );
  const [files, setFiles] = useState<Registry.SkillFile[]>(() =>
    detail?.kind === "skill" ? detail.spec.files : [],
  );
  const [reloadOpen, setReloadOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const { pending, runDetailed } = useAction();
  const deleteAction = useAction();
  const guard = useDirtyGuard(draft, baseline, {
    disabled: readOnly || legacy,
  });

  useEffect(() => {
    if (issueFocusTick > 0) focusFirstInvalid(issues);
  }, [issueFocusTick, issues]);

  function updateDraft(next: RegistryDraft) {
    dispatch({ type: "edit", draft: next });
  }

  function updateCommon(patch: Partial<CommonFields>) {
    dispatch({ type: "edit", draft: patchCommonFields(draft, patch) });
  }

  const formMessages = {
    rules: {
      tool: tRules("issues.tool"),
      duplicate: tRules("issues.duplicate"),
    },
    header: {
      emptyKey: t("mcp.headerIssues.emptyKey"),
      duplicate: t("mcp.headerIssues.duplicate"),
    },
  };

  const labels = { labels: { transport: t("mcp.transport") } };

  async function submit() {
    if (readOnly || pending || conflict || legacy) return;
    const found = toInput(draft, formMessages);
    if ("issues" in found) {
      dispatch({ type: "failed", issues: found.issues });
      return;
    }
    dispatch({ type: "saveStarted" });
    const result = await runDetailed(() =>
      id
        ? client.registry.update(id, found.input)
        : client.registry.create(found.input),
    );
    if ("failure" in result) {
      const foundConflict = conflictOf(result.failure);
      if (foundConflict) {
        const parsed = Registry.Item.safeParse(foundConflict.current);
        const failure = errorMessage(result.failure);
        dispatch({
          type: "conflict",
          conflict: {
            message: failure,
            ...(parsed.success ? { current: parsed.data } : {}),
          },
          issues: {},
          failure,
        });
        return;
      }
      const mapped = mapError(result.failure);
      dispatch({
        type: "failed",
        failure: mapped.message,
        issues: mapped.issues,
      });
      return;
    }
    const savedItem = result.value;
    dispatch({ type: "saved", draft: toDraft(savedItem) });
    if (savedItem.kind === "skill") setFiles(savedItem.spec.files);
    invalidateEvent("registry.saved");
    if (!id) router.push(`/registry/${savedItem.id}`);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!conflict) void submit();
    }
  }

  async function remove(): Promise<boolean> {
    if (!id || !canDelete) return false;
    setDeleteError(undefined);
    const result = await deleteAction.runDetailed(() =>
      client.registry.remove(id),
    );
    if ("failure" in result) {
      setDeleteError(errorMessage(result.failure));
      return false;
    }
    invalidateEvent("registry.deleted");
    router.push("/registry");
    return true;
  }

  async function applyReload(): Promise<boolean> {
    let current = conflict?.current;
    if (!current && id) {
      try {
        current = await client.registry.get(id);
      } catch (cause) {
        dispatch({
          type: "failed",
          failure: errorMessage(cause),
          issues: {},
        });
        return false;
      }
    }
    if (current) {
      dispatch({ type: "reloaded", draft: toDraft(current), saved: false });
      if (current.kind === "skill") setFiles(current.spec.files);
    } else {
      dispatch({ type: "reloaded", saved: false });
    }
    onReload?.();
    return true;
  }

  const canDelete = Boolean(
    usage && usage.agents.length === 0 && !usage.ceiling,
  );
  const deleteDisabledReason = !usage
    ? usageError
      ? t("usage.loadFailed")
      : t("usage.loading")
    : usage.ceiling
      ? t("usage.ceilingHint")
      : usage.agents.length > 0
        ? t("usage.agentsHint", { count: usage.agents.length })
        : undefined;

  const fieldDisabled = readOnly || pending || legacy;
  const saveState: SaveState = pending
    ? "saving"
    : saveError || conflict
      ? "error"
      : guard.dirty
        ? "dirty"
        : saved
          ? "saved"
          : "clean";
  const title = draft.name.trim() || detail?.name || t("newTitle");

  return (
    <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      <EditorPage
        width="registry"
        title={title}
        breadcrumbs={
          <Breadcrumbs>
            <Anchor
              component={Link}
              href="/registry"
              size="sm"
              onNavigate={guard.onNavigate}
            >
              {t("title")}
            </Anchor>
          </Breadcrumbs>
        }
        meta={
          <Badge variant="light" color="gray" size="sm">
            {t(`kindSingular.${draft.kind}`)}
          </Badge>
        }
        actions={
          id && detail && !readOnly ? (
            <Button
              type="button"
              variant="subtle"
              color="red"
              leftSection={<IconTrash size={16} aria-hidden />}
              onClick={() => {
                setDeleteError(undefined);
                setDeleteOpen(true);
              }}
              disabled={!canDelete || pending || deleteAction.pending}
              title={deleteDisabledReason}
            >
              {tCommon("delete")}
            </Button>
          ) : undefined
        }
      >
        <EditorGrid
          main={
            <Stack gap="lg">
              {readOnly && (
                <Alert color="blue" title={t("readOnlyTitle")}>
                  {t("readOnlyHint")}
                </Alert>
              )}
              {legacy && (
                <Alert color="yellow" title={t("mcp.legacyTitle")}>
                  {t("mcp.legacyHint")}
                </Alert>
              )}
              {conflict && (
                <Alert color="red" title={t("conflictTitle")} role="alert">
                  <Stack gap="sm">
                    <Text size="sm">{t("conflictHint")}</Text>
                    {id && (
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        w="fit-content"
                        onClick={() => setReloadOpen(true)}
                      >
                        {t("reload")}
                      </Button>
                    )}
                  </Stack>
                </Alert>
              )}
              <FieldIssueSummary issues={issues} labels={labels} />
              <BasicsSection
                draft={draft}
                kind={draft.kind}
                onChange={updateCommon}
                issues={issues}
                disabled={fieldDisabled}
              />
              {draft.kind === "policy" && (
                <PolicySection
                  draft={draft}
                  onChange={updateDraft}
                  issues={issues}
                  disabled={fieldDisabled}
                />
              )}
              {draft.kind === "skill" && (
                <>
                  <SkillFields
                    draft={draft}
                    onChange={updateDraft}
                    issues={issues}
                    disabled={fieldDisabled}
                  />
                  <SkillFilesSection
                    itemID={id}
                    files={files}
                    onFilesChange={setFiles}
                    readOnly={readOnly}
                    disabled={pending}
                  />
                </>
              )}
              {draft.kind === "prompt" && (
                <PromptFields
                  draft={draft}
                  onChange={updateDraft}
                  issues={issues}
                  disabled={fieldDisabled}
                />
              )}
              {draft.kind === "mcp" && (
                <McpSection
                  itemID={id}
                  legacy={legacy}
                  draft={draft}
                  onChange={updateDraft}
                  issues={issues}
                  readOnly={readOnly}
                  pending={pending}
                />
              )}
            </Stack>
          }
          aside={
            <UsageSection
              usage={usage}
              error={usageError}
              onRetry={onUsageRetry}
              notSaved={!id}
            />
          }
        />
        {!readOnly && !legacy && (
          <StickyActionBar>
            <SaveStatus
              state={saveState}
              error={conflict ? t("conflictTitle") : saveError}
            />
            <Button
              type="submit"
              loading={pending}
              disabled={pending || Boolean(conflict)}
            >
              {tCommon("save")}
            </Button>
          </StickyActionBar>
        )}
      </EditorPage>
      <ConfirmModal
        opened={reloadOpen}
        onClose={() => setReloadOpen(false)}
        onConfirm={applyReload}
        title={t("reloadTitle")}
        confirmLabel={t("reload")}
        color="blue"
      >
        {t("reloadHint")}
      </ConfirmModal>
      <ConfirmModal
        opened={deleteOpen}
        onClose={() => {
          if (!deleteAction.pending) {
            setDeleteOpen(false);
            setDeleteError(undefined);
          }
        }}
        onConfirm={remove}
        title={t("delete.title")}
        confirmLabel={tCommon("delete")}
        pending={deleteAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">{t("delete.body", { name: title })}</Text>
          {deleteError && (
            <Alert color="red" title={t("delete.failed")} role="alert">
              {deleteError}
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
    </form>
  );
}
