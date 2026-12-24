"use client";

import {
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import {
  ChangeRequestsPanel,
  type ChangeRequestsApi,
} from "@/app/_components/change-requests-panel";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { MaintainersPanel } from "@/app/_components/maintainers-panel";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import type { SaveState } from "@/app/_components/save-status";
import {
  WorkbenchFrame,
  type WorkbenchAction,
  type WorkbenchTabs,
} from "@/app/_components/workbench-frame";
import { client } from "@/app/_lib/client";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  parseRegistryEditorTab,
  publishRegistryItem,
  fetchRegistryVersions,
} from "../_lib/history";
import { releaseEffect, releaseState } from "../_lib/workbench";
import { autoPromoteOff } from "../_lib/labels";
import {
  emptyDraft,
  patchCommonFields,
  toDraft,
  toInput,
  type CommonFields,
  type RegistryDraft,
} from "../_lib/item-form";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest, manifestFileName } from "../_lib/manifest";
import { GuardrailTestBench } from "./guardrail-test-bench";
import { RegistryLabelsPanel } from "./labels-panel";
import {
  BasicsSection,
  GuardrailSection,
  PolicySection,
  PromptFields,
  SkillFields,
  UsageSection,
} from "./registry-sections";
import { SkillFilesSection } from "./skill-files-section";
import { RegistryVersionsPanel } from "./versions-panel";
import { PromoteDialog, type PromoteDialogProps } from "./promote-dialog";

export type RegistryEditorProps = {
  kind?: Registry.Kind;
  detail?: Registry.Item;
  usage?: Registry.Usage;
  usageError?: string;
  onUsageRetry?: () => void;
  readOnly?: boolean;
  onReload?: () => void;
};
/** The promote dialog for `production`, with the versions it needs. */
function MakeLiveDialog({
  itemID,
  ...props
}: Omit<PromoteDialogProps, "opened" | "label" | "versions">) {
  const load = useCallback(() => fetchRegistryVersions(itemID), [itemID]);
  const versions = useResource(`registry:${itemID}:versions`, load);
  return (
    <PromoteDialog
      opened
      itemID={itemID}
      label={Registry.DEFAULT_LABEL}
      versions={versions.data ?? []}
      {...props}
    />
  );
}

/** Controlled registry item editor for policies, guardrails, skills and prompt blocks. */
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
  const user = useOptionalAuth()?.user ?? { id: "", role: "admin" as const };
  const router = useRouter();
  const providers = useResource("provider.list", () => {
    const provider = client.provider;
    if (!provider || typeof provider.list !== "function")
      return Promise.resolve([] as Provider.Info[]);
    return provider.list();
  });
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const id = detail?.id;
  const changeApi = useMemo<ChangeRequestsApi>(
    () => ({
      list: () => client.registry.changes(id ?? ""),
      open: (input) => client.registry.openChange(id ?? "", input),
      update: (changeID, input) =>
        client.registry.updateChange(id ?? "", changeID, input as never),
      submit: (changeID, input) =>
        client.registry.submitChange(id ?? "", changeID, input),
      approve: (changeID, input) =>
        client.registry.approveChange(id ?? "", changeID, input),
      reject: (changeID, input) =>
        client.registry.rejectChange(id ?? "", changeID, input),
      rebase: (changeID, input) =>
        client.registry.rebaseChange(id ?? "", changeID, input),
    }),
    [id],
  );
  const locked = readOnly;
  const versioned = detail !== undefined;
  const guardrail = kind === "guardrail" || detail?.kind === "guardrail";
  const tab = parseRegistryEditorTab(
    searchParams.get("tab"),
    versioned,
    guardrail,
  );
  const [draft, setDraft] = useState<RegistryDraft>(() =>
    detail ? toDraft(detail) : emptyDraft(kind ?? "policy"),
  );
  const [baseline, setBaseline] = useState<RegistryDraft>(() =>
    detail ? toDraft(detail) : emptyDraft(kind ?? "policy"),
  );
  const [changelog, setChangelog] = useState("");
  const [revision, setRevision] = useState<number | undefined>(
    detail?.revision,
  );
  const [files, setFiles] = useState<Registry.SkillFile[]>(() =>
    detail?.kind === "skill" ? detail.spec.files : [],
  );
  const [issues, setIssues] = useState<Issues>({});
  const [saveError, setSaveError] = useState<string>();
  const [conflict, setConflict] = useState<{
    message: string;
    current?: Registry.Item;
  }>();
  const [reloadOpen, setReloadOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [makeLiveOpen, setMakeLiveOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const focusRequest = useRef(false);
  const { pending, runDetailed } = useAction();
  const deleteAction = useAction();
  const releaseAction = useAction();
  const loadSettings = useCallback(
    () => client.settings?.get() ?? Promise.resolve(undefined),
    [],
  );
  const settings = useResource("settings.info", loadSettings);
  const exportAction = useAction();
  const guard = useDirtyGuard(
    { draft, changelog },
    { draft: baseline, changelog: "" },
    { disabled: locked },
  );

  useEffect(() => {
    if (!focusRequest.current) return;
    focusRequest.current = false;
    focusFirstInvalid(issues);
  }, [issues]);

  function updateDraft(next: RegistryDraft) {
    setDraft(next);
    setSaved(false);
    setSaveError(undefined);
  }

  function updateCommon(patch: Partial<CommonFields>) {
    setDraft((last) => patchCommonFields(last, patch));
    setSaved(false);
    setSaveError(undefined);
  }

  function updateChangelog(next: string) {
    setChangelog(next);
    setSaved(false);
    setSaveError(undefined);
  }

  /** Publishes the saved item, which differs from the latest version after a manifest import. */
  async function release() {
    if (
      !id ||
      locked ||
      guard.dirty ||
      conflict ||
      pending ||
      releaseAction.pending
    ) {
      return;
    }
    setSaveError(undefined);
    const result = await releaseAction.runDetailed(() =>
      publishRegistryItem(id, {}),
    );
    if ("failure" in result) {
      const foundConflict = conflictOf(result.failure);
      if (foundConflict) {
        const parsed = Registry.Item.safeParse(foundConflict.current);
        setConflict({
          message: errorMessage(result.failure),
          ...(parsed.success ? { current: parsed.data } : {}),
        });
        return;
      }
      setSaveError(mapError(result.failure).message);
      return;
    }
    setChangelog("");
    setSaved(true);
    setConflict(undefined);
    setSaveError(undefined);
    invalidate(`registry:${id}`);
    onReload?.();
  }

  function changeTab(next: string) {
    const params = new URLSearchParams(searchString);
    const query = writeParam(params, "tab", next === "editor" ? null : next);
    router.replace(withQuery(pathname, query), { scroll: false });
  }

  const formMessages = {
    rules: {
      tool: tRules("issues.tool"),
      duplicate: tRules("issues.duplicate"),
    },
    guardrail: {
      schema: t("guardrail.schemaInvalid"),
      template: t("guardrail.templateInvalid"),
      blockValues: t("guardrail.blockValuesInvalid"),
    },
  };

  async function submit() {
    if (locked || pending || conflict) return;
    const found = toInput(draft, formMessages, changelog);
    if ("issues" in found) {
      focusRequest.current = true;
      setIssues(found.issues);
      setSaveError(undefined);
      return;
    }
    setIssues({});
    setSaveError(undefined);
    const result = await runDetailed(() =>
      id
        ? client.registry.update(id, {
            ...found.input,
            revision: revision ?? detail?.revision ?? 1,
          })
        : client.registry.create(found.input),
    );
    if ("failure" in result) {
      const foundConflict = conflictOf(result.failure);
      if (foundConflict) {
        const parsed = Registry.Item.safeParse(foundConflict.current);
        setConflict({
          message: errorMessage(result.failure),
          ...(parsed.success ? { current: parsed.data } : {}),
        });
        return;
      }
      const mapped = mapError(result.failure);
      setSaveError(mapped.message);
      if (Object.keys(mapped.issues).length > 0) {
        focusRequest.current = true;
        setIssues(mapped.issues);
      }
      return;
    }
    const savedItem = result.value;
    const next = toDraft(savedItem);
    setDraft(next);
    setBaseline(next);
    setRevision(savedItem.revision);
    setChangelog("");
    if (savedItem.kind === "skill") setFiles(savedItem.spec.files);
    setSaved(true);
    setConflict(undefined);
    setSaveError(undefined);
    setIssues({});
    invalidate("registry");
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

  async function exportManifest() {
    if (
      !id ||
      !detail ||
      (detail.kind !== "skill" &&
        detail.kind !== "prompt" &&
        detail.kind !== "policy") ||
      exportAction.pending
    )
      return;
    setExportError(undefined);
    const result = await exportAction.runDetailed(() =>
      manifestApi.export(
        id,
        undefined,
        manifestFileName(detail.name, detail.kind),
      ),
    );
    if ("failure" in result) {
      setExportError(errorMessage(result.failure));
      return;
    }
    downloadManifest(result.value.blob, result.value.filename);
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
    invalidate("registry");
    router.push("/registry");
    return true;
  }

  async function applyReload(): Promise<boolean> {
    let current = conflict?.current;
    if (!current && id) {
      try {
        current = await client.registry.get(id);
      } catch (cause) {
        setSaveError(errorMessage(cause));
        return false;
      }
    }
    if (current) {
      const next = toDraft(current);
      setDraft(next);
      setBaseline(next);
      setRevision(current.revision);
      if (current.kind === "skill") setFiles(current.spec.files);
    }
    setConflict(undefined);
    setIssues({});
    setSaveError(undefined);
    setChangelog("");
    setSaved(false);
    onReload?.();
    return true;
  }

  const canDelete = Boolean(
    usage && usage.agents.length === 0 && !usage.ceiling && !usage.platform,
  );
  const deleteDisabledReason = !usage
    ? usageError
      ? t("usage.loadFailed")
      : t("usage.loading")
    : usage.ceiling
      ? t("usage.ceilingHint")
      : usage.platform
        ? t("usage.platformHint")
        : usage.agents.length > 0
          ? t("usage.agentsHint", { count: usage.agents.length })
          : undefined;

  const fieldDisabled = locked || pending;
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
  const state = releaseState(detail);
  const autoPromote =
    settings.data !== undefined && !autoPromoteOff(settings.data);
  const releaseBlocked =
    pending || releaseAction.pending || Boolean(conflict) || guard.dirty;
  const status = [
    t(`workbench.status.${state.status}`, {
      published: "live" in state ? state.live : 0,
      version: "latest" in state ? state.latest : 0,
    }),
    ...(guard.dirty && id ? [t("workbench.status.unsaved")] : []),
  ].join(" · ");

  /** The next step this item is waiting on: saving first, then whatever is not live yet. */
  function primaryAction(): WorkbenchAction | undefined {
    if (locked) return undefined;
    if (!id || guard.dirty || pending || conflict) {
      return {
        label: t(
          autoPromote && !guardrail
            ? "workbench.saveLive"
            : "workbench.savePublish",
        ),
        submit: true,
        loading: pending,
        disabled: pending || releaseAction.pending || Boolean(conflict),
      };
    }
    if (!("action" in state)) return undefined;
    if (state.action === "publish") {
      return {
        label: t(
          autoPromote && !guardrail
            ? "workbench.publishLive"
            : "release.publish",
        ),
        onClick: () => void release(),
        loading: releaseAction.pending,
        disabled: releaseBlocked,
      };
    }
    return {
      label: t("workbench.makeLive", { version: state.latest }),
      onClick: () => setMakeLiveOpen(true),
      disabled: releaseBlocked,
    };
  }

  const editorFields = (
    <>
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
            onFilesChange={(next) => {
              setFiles(next);
              // Each file change publishes, so the header's version is stale.
              if (id) invalidate(`registry.item:${id}`);
            }}
            readOnly={locked}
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
      {draft.kind === "guardrail" && (
        <GuardrailSection
          draft={draft}
          onChange={updateDraft}
          issues={issues}
          disabled={fieldDisabled}
          providers={providers.data ?? []}
        />
      )}
      {!locked && (
        <FormSection
          id="changelog"
          title={t("changelog.title")}
          description={t("changelog.hint")}
        >
          <Textarea
            id={fieldAnchorId("changelog")}
            label={t("changelog.label")}
            value={changelog}
            onChange={(event) => updateChangelog(event.currentTarget.value)}
            error={issues.changelog}
            maxLength={500}
            autosize
            minRows={2}
            disabled={fieldDisabled}
          />
        </FormSection>
      )}
    </>
  );

  const usageSection = (
    <UsageSection
      usage={usage}
      error={usageError}
      onRetry={onUsageRetry}
      notSaved={!id}
    />
  );
  const effect = t(
    `workbench.effect.${releaseEffect(draft.kind, usage?.ceiling)}`,
  );
  /** Every Release panel says what publishing changes, and offers to publish the saved item. */
  const released = (content: ReactNode) => (
    <Stack gap="lg">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{effect}</Text>
        {!locked && state.status !== "unpublished" && (
          <Button
            type="button"
            variant="default"
            size="xs"
            loading={releaseAction.pending}
            disabled={releaseBlocked}
            title={guard.dirty ? t("release.saveFirst") : undefined}
            onClick={() => void release()}
          >
            {t("workbench.publishSaved")}
          </Button>
        )}
      </Stack>
      {content}
    </Stack>
  );
  const groups: WorkbenchTabs["groups"] | undefined =
    id && detail
      ? {
          build: [
            {
              value: "editor",
              label: t("tabs.editor"),
              content: <Stack gap="xl">{editorFields}</Stack>,
            },
          ],
          test: guardrail
            ? [
                {
                  value: "test",
                  label: t("tabs.test"),
                  content: <GuardrailTestBench itemID={id} />,
                },
              ]
            : [],
          release: [
            {
              value: "versions",
              label: t("tabs.versions"),
              content: released(
                <RegistryVersionsPanel
                  itemID={id}
                  usageAgents={usage?.agents ?? []}
                  name={detail.name}
                  kind={detail.kind}
                  readOnly={readOnly}
                  onChanged={onReload}
                  effect={effect}
                />,
              ),
            },
            {
              value: "labels",
              label: t("tabs.labels"),
              content: released(
                <RegistryLabelsPanel
                  item={detail}
                  usage={usage}
                  readOnly={readOnly}
                  onChanged={onReload}
                  effect={effect}
                />,
              ),
            },
            {
              value: "changes",
              label: t("tabs.changes"),
              content: released(
                <ChangeRequestsPanel
                  cacheKey={`registry:${id}:changes`}
                  api={changeApi}
                  user={user}
                  maintainers={detail.maintainers ?? []}
                  defaultBaseVersion={
                    detail.labels?.latest ?? detail.labels?.production ?? 1
                  }
                />,
              ),
            },
          ],
          operate: [
            { value: "usage", label: t("tabs.usage"), content: usageSection },
          ],
          settings: [
            {
              value: "maintainers",
              label: t("tabs.maintainers"),
              content: (
                <MaintainersPanel
                  maintainers={detail.maintainers ?? []}
                  user={user}
                  onSave={async (maintainers) => {
                    const saved = await client.registry.maintainers(id, {
                      maintainers,
                    });
                    onReload?.();
                    return saved.maintainers ?? [];
                  }}
                />
              ),
            },
          ],
        }
      : undefined;
  const exportable =
    detail?.kind === "skill" ||
    detail?.kind === "prompt" ||
    detail?.kind === "policy";

  return (
    <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      <WorkbenchFrame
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
        health={
          <Badge variant="light" color="gray" size="sm">
            {t(`kindSingular.${draft.kind}`)}
          </Badge>
        }
        status={status}
        saveStatus={
          locked
            ? undefined
            : {
                state: saveState,
                error: conflict ? t("conflictTitle") : saveError,
              }
        }
        primary={primaryAction()}
        menu={
          exportable
            ? {
                export: {
                  label: t("manifest.export"),
                  onClick: () => void exportManifest(),
                  disabled:
                    exportAction.pending || pending || deleteAction.pending,
                },
                ...(locked
                  ? {}
                  : {
                      delete: {
                        label: tCommon("delete"),
                        onClick: () => {
                          setDeleteError(undefined);
                          setDeleteOpen(true);
                        },
                        disabled: !canDelete || pending || deleteAction.pending,
                        disabledReason: deleteDisabledReason,
                      },
                    }),
              }
            : undefined
        }
        tabs={groups && { groups, value: tab, onChange: changeTab }}
        notices={
          <>
            {readOnly && (
              <Alert color="blue" title={t("readOnlyTitle")}>
                {t("readOnlyHint")}
              </Alert>
            )}
            {exportError && (
              <Alert
                color="red"
                title={t("manifest.exportFailed")}
                role="alert"
              >
                <Text size="sm">{exportError}</Text>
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
            <FieldIssueSummary issues={issues} />
          </>
        }
      >
        <Stack gap="xl">
          {editorFields}
          {usageSection}
        </Stack>
      </WorkbenchFrame>
      {id && makeLiveOpen && (
        <MakeLiveDialog
          itemID={id}
          currentVersion={detail?.labels?.[Registry.DEFAULT_LABEL]}
          usageAgents={usage?.agents ?? []}
          note={effect}
          onClose={() => setMakeLiveOpen(false)}
          onPromoted={() => {
            invalidate(`registry:${id}`);
            onReload?.();
          }}
        />
      )}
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
