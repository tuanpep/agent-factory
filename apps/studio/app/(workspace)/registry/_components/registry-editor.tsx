"use client";

import {
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Group,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { Registry } from "@xone/contracts/registry";
import { IconDownload, IconTrash } from "@tabler/icons-react";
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
} from "react";

import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { ChangeRequestsPanel, type ChangeRequestsApi } from "@/app/_components/change-requests-panel";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { MaintainersPanel } from "@/app/_components/maintainers-panel";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import { EditorPage } from "@/app/_components/editor-page";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import {
  SectionPanels,
  type SectionTabItem,
} from "@/app/_components/section-tabs";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  parseRegistryEditorTab,
  promoteRegistryLabel,
  publishRegistryItem,
} from "../_lib/history";
import { autoPromoteOff, hasUnpublishedChanges } from "../_lib/labels";
import {
  emptyDraft,
  isLegacyStdio,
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
import { McpMigrationNotice } from "./mcp-migration-notice";
import { McpSection } from "./mcp-section";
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
      update: (changeID, input) => client.registry.updateChange(id ?? "", changeID, input as never),
      submit: (changeID, input) => client.registry.submitChange(id ?? "", changeID, input),
      approve: (changeID, input) => client.registry.approveChange(id ?? "", changeID, input),
      reject: (changeID, input) => client.registry.rejectChange(id ?? "", changeID, input),
      rebase: (changeID, input) => client.registry.rebaseChange(id ?? "", changeID, input),
    }),
    [id],
  );
  const legacy = isLegacyStdio(detail);
  const mcpReadOnly = kind === "mcp" || detail?.kind === "mcp";
  const locked = readOnly || mcpReadOnly;
  const versioned = detail !== undefined && detail.kind !== "mcp";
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
  const [deleteError, setDeleteError] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const focusRequest = useRef(false);
  const { pending, runDetailed } = useAction();
  const deleteAction = useAction();
  const releaseAction = useAction();
  const loadSettings = useCallback(
    () => (versioned ? client.settings.get() : Promise.resolve(undefined)),
    [versioned],
  );
  const settings = useResource(
    versioned ? "settings.info" : "registry.settings.none",
    loadSettings,
  );
  const exportAction = useAction();
  const guard = useDirtyGuard(
    { draft, changelog },
    { draft: baseline, changelog: "" },
    { disabled: locked || legacy },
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

  async function release(mode: "publish" | "production") {
    if (
      !id ||
      locked ||
      legacy ||
      guard.dirty ||
      conflict ||
      pending ||
      releaseAction.pending
    ) {
      return;
    }
    setSaveError(undefined);
    const note = changelog.trim();
    const result = await releaseAction.runDetailed(async () => {
      const published = await publishRegistryItem(
        id,
        note ? { changelog: note } : {},
      );
      if (mode === "production" && autoPromoteOff(settings.data)) {
        const labels =
          detail && "labels" in detail ? (detail.labels ?? {}) : {};
        const expected = labels[Registry.DEFAULT_LABEL];
        return promoteRegistryLabel(id, Registry.DEFAULT_LABEL, {
          version: published.version,
          ...(expected === undefined ? {} : { expectedVersion: expected }),
        });
      }
      return published;
    });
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
    header: {
      emptyKey: t("mcp.headerIssues.emptyKey"),
      duplicate: t("mcp.headerIssues.duplicate"),
    },
    guardrail: {
      schema: t("guardrail.schemaInvalid"),
      template: t("guardrail.templateInvalid"),
      blockValues: t("guardrail.blockValuesInvalid"),
    },
  };

  const labels = { labels: { transport: t("mcp.transport") } };

  async function submit() {
    if (locked || pending || conflict || legacy) return;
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

  const fieldDisabled = locked || pending || legacy;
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
            onFilesChange={setFiles}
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
      {draft.kind === "mcp" && (
        <McpSection
          itemID={id}
          legacy={legacy}
          draft={draft}
          onChange={updateDraft}
          issues={issues}
          readOnly={locked}
          pending={pending}
        />
      )}
      {!locked && draft.kind !== "mcp" && (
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
  const tabItems: SectionTabItem[] | undefined = versioned
    ? [
        {
          value: "editor",
          label: t("tabs.editor"),
          content: <Stack gap="xl">{editorFields}</Stack>,
        },
        {
          value: "versions",
          label: t("tabs.versions"),
          content: id ? (
            <RegistryVersionsPanel
              itemID={id}
              usageAgents={usage?.agents ?? []}
              name={detail?.name}
              kind={detail?.kind}
              readOnly={readOnly ?? locked}
              onChanged={onReload}
            />
          ) : null,
        },
        {
          value: "labels",
          label: t("tabs.labels"),
          content:
            id && detail ? (
              <RegistryLabelsPanel
                item={detail}
                usage={usage}
                readOnly={readOnly}
                onChanged={onReload}
              />
            ) : null,
        },
        {
          value: "changes",
          label: t("tabs.changes"),
          content:
            id && detail ? (
              <ChangeRequestsPanel
                cacheKey={`registry:${id}:changes`}
                api={changeApi}
                user={user}
                maintainers={detail.maintainers ?? []}
                defaultBaseVersion={detail.labels?.latest ?? detail.labels?.production ?? 1}
              />
            ) : null,
        },
        {
          value: "maintainers",
          label: t("tabs.maintainers"),
          content:
            id && detail ? (
              <MaintainersPanel
                maintainers={detail.maintainers ?? []}
                user={user}
                onSave={async (maintainers) => {
                  const saved = await client.registry.maintainers(id, { maintainers });
                  onReload?.();
                  return saved.maintainers ?? [];
                }}
              />
            ) : null,
        },
        ...(guardrail
          ? [
              {
                value: "test",
                label: t("tabs.test"),
                content: id ? (
                  <GuardrailTestBench itemID={id} />
                ) : (
                  <Text size="sm" c="dimmed">
                    {t("guardrail.test.saveFirst")}
                  </Text>
                ),
              },
            ]
          : []),
        { value: "usage", label: t("tabs.usage"), content: usageSection },
      ]
    : undefined;

  return (
    <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      <EditorPage
        width="registry"
        tabs={
          tabItems && {
            items: tabItems,
            value: tab,
            onChange: changeTab,
            ariaLabel: t("tabs.label"),
          }
        }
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
          <Group gap="xs" wrap="wrap">
            <Badge variant="light" color="gray" size="sm">
              {t(`kindSingular.${draft.kind}`)}
            </Badge>
            {versioned &&
              detail &&
              autoPromoteOff(settings.data) &&
              hasUnpublishedChanges(detail) && (
                <Badge variant="light" color="yellow" size="sm">
                  {t("release.unpublishedChanges")}
                </Badge>
              )}
          </Group>
        }
        actions={
          id &&
          detail &&
          (detail.kind === "skill" ||
            detail.kind === "prompt" ||
            detail.kind === "policy") ? (
            <Group gap="sm">
              <Button
                type="button"
                variant="default"
                leftSection={<IconDownload size={16} aria-hidden />}
                loading={exportAction.pending}
                disabled={pending || deleteAction.pending}
                onClick={() => void exportManifest()}
              >
                {t("manifest.export")}
              </Button>
              {!locked && (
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
              )}
            </Group>
          ) : undefined
        }
      >
        <Stack gap="xl">
          {mcpReadOnly && <McpMigrationNotice />}
          {readOnly && !mcpReadOnly && (
            <Alert color="blue" title={t("readOnlyTitle")}>
              {t("readOnlyHint")}
            </Alert>
          )}
          {legacy && (
            <Alert color="yellow" title={t("mcp.legacyTitle")}>
              {t("mcp.legacyHint")}
            </Alert>
          )}
          {exportError && (
            <Alert color="red" title={t("manifest.exportFailed")} role="alert">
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
          <FieldIssueSummary issues={issues} labels={labels} />
          {tabItems ? (
            <SectionPanels items={tabItems} />
          ) : (
            <>
              {editorFields}
              {usageSection}
            </>
          )}
        </Stack>
        {!locked && !legacy && (
          <StickyActionBar>
            <SaveStatus
              state={saveState}
              error={conflict ? t("conflictTitle") : saveError}
            />
            <Group gap="sm" wrap="wrap">
              <Button
                type="submit"
                loading={pending}
                disabled={pending || releaseAction.pending || Boolean(conflict)}
              >
                {tCommon("save")}
              </Button>
              {id && versioned && (
                <>
                  <Button
                    type="button"
                    variant="default"
                    loading={releaseAction.pending}
                    disabled={
                      pending ||
                      releaseAction.pending ||
                      Boolean(conflict) ||
                      guard.dirty
                    }
                    title={guard.dirty ? t("release.saveFirst") : undefined}
                    onClick={() => void release("publish")}
                  >
                    {t("release.publish")}
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    loading={releaseAction.pending}
                    disabled={
                      pending ||
                      releaseAction.pending ||
                      Boolean(conflict) ||
                      guard.dirty
                    }
                    title={guard.dirty ? t("release.saveFirst") : undefined}
                    onClick={() => void release("production")}
                  >
                    {t("release.publishToProduction")}
                  </Button>
                </>
              )}
            </Group>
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
