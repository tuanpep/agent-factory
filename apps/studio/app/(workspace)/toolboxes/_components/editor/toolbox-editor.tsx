"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  List,
  Stack,
  Text,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { useReadOnlyHint } from "@/app/_components/auth/admin-only";
import { useAuth } from "@/app/_components/auth/auth-context";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import {
  FieldIssueSummary,
  useFieldLabels,
} from "@/app/_components/field-issue-summary";
import type { SaveState } from "@/app/_components/save-status";
import { StatusBadge } from "@/app/_components/status-badge";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import {
  WorkbenchFrame,
  type WorkbenchSection,
} from "@/app/_components/workbench-frame";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { canDirectPublish, canSubmit, isAdmin } from "@/app/_lib/roles";
import {
  issueRows,
  toIssues,
  type Issues,
  type PathLabelOptions,
} from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { mayBuild } from "@/app/_lib/workspace-scope";
import { ToolboxAgentsPanel } from "../agents/agents-panel";
import { AuthSchemesPanel } from "./auth-schemes-panel";
import { ToolboxChanges } from "../changes/toolbox-changes";
import { ProcessDiagrams } from "../process/process-diagrams";
import { ForkModal } from "../fork-modal";
import { SettingsPanel } from "../settings/settings-panel";
import { GeneralPanel } from "./general-panel";
import { useKeptSections } from "./kept-sections";
import { OperationsPanel } from "./operations-panel";
import { SourcesPanel } from "./sources-panel";
import { canMaintainToolbox } from "../../_lib/settings";
import { parseToolboxTab, validationTabCounts } from "../../_lib/tabs";
import { TestPanel } from "../test/test-panel";
import {
  afterDraftSave,
  afterPublishedChange,
  conflictFromFailure,
  emptyDraft,
  mergeSavedOpenApi,
  toDraft,
  toInput,
  type AuthSchemeDraft,
  type ExpectedVersions,
  type SourceDraft,
  type ToolboxDraft,
} from "../../_lib/toolbox-form";
import { manifestApi } from "../../_lib/manifest-api";
import { hashMatchState } from "../../_lib/toolbox-diff";
import { primaryAction, statusParts } from "../../_lib/workbench";
import { PublishDialog } from "../versions/publish-dialog";
import { ToolboxRelease } from "../versions/toolbox-release";

const ISSUE_SUMMARY_ID = "field-issues";

const loadSecrets = () => client.secret.list();

function downloadFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ValidationAlert({
  validation,
  labels,
}: {
  validation: Toolbox.Validation;
  labels: PathLabelOptions;
}) {
  const t = useTranslations("Toolboxes.validation");
  const localizedLabels = useFieldLabels(labels);
  if (validation.ok) {
    return (
      <Alert color="green" title={t("ok")} role="status">
        {validation.tools.length > 0 ? (
          <Stack gap={4}>
            <Text size="sm">
              {t("tools", { count: validation.tools.length })}
            </Text>
            <List size="sm">
              {validation.tools.map((tool) => (
                <List.Item key={tool.toolName}>{tool.toolName}</List.Item>
              ))}
            </List>
          </Stack>
        ) : (
          <Text size="sm">{t("noTools")}</Text>
        )}
      </Alert>
    );
  }
  const rows = issueRows(toIssues(validation.errors), localizedLabels);
  return (
    <Alert color="red" title={t("failed")} role="alert">
      <List size="sm">
        {rows.map((row) => (
          <List.Item key={row.path}>
            {row.label}: {row.message}
          </List.Item>
        ))}
      </List>
    </Alert>
  );
}

export function ToolboxEditor({ detail }: { detail?: Toolbox.Detail }) {
  const t = useTranslations("Toolboxes");
  const tReview = useTranslations("Toolboxes.versions.review");
  const tEditor = useTranslations("Toolboxes.editor");
  const tTabs = useTranslations("Toolboxes.tabs");
  const tActions = useTranslations("Toolboxes.actions");
  const tDelete = useTranslations("Toolboxes.delete");
  const tFork = useTranslations("Toolboxes.fork");
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const tab = parseToolboxTab(searchParams.get("tab"));

  const [loaded, setLoaded] = useState<Toolbox.Detail | undefined>(detail);
  const [draft, setDraft] = useState<ToolboxDraft>(() =>
    detail ? toDraft(detail.spec) : emptyDraft(),
  );
  const [baseline, setBaseline] = useState<ToolboxDraft>(() =>
    detail ? toDraft(detail.spec) : emptyDraft(),
  );
  const [expected, setExpected] = useState<ExpectedVersions>(() => ({
    draftVersion: detail?.draftVersion,
    publishedVersion: detail?.publishedVersion ?? null,
  }));
  const [issues, setIssues] = useState<Issues>({});
  const [releasing, setReleasing] = useState<"publish" | "submit">();
  const [conflict, setConflict] = useState<Toolbox.Conflict>();
  const [validation, setValidation] = useState<Toolbox.Validation>();
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [busyKind, setBusyKind] = useState<"save" | "validate">();
  const [issueFocusTick, setIssueFocusTick] = useState(0);
  const [editorRevision, setEditorRevision] = useState(0);
  const [reloadOpen, setReloadOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const [forkOpen, setForkOpen] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const [reloads, setReloads] = useState(0);
  const kept = useKeptSections(reloads);
  const { pending, runDetailed } = useAction();
  const deleteAction = useAction();
  const secrets = useResource("secret.list", loadSecrets);

  const secretNames = useMemo(
    () => (secrets.data ?? []).map((item) => item.name).sort(),
    [secrets.data],
  );
  const canManage =
    loaded === undefined ? true : canMaintainToolbox(user, loaded);
  const isNew = loaded === undefined;
  const readOnlyHint = useReadOnlyHint(user, tEditor("ownerHint"));
  const guard = useDirtyGuard(draft, baseline, { disabled: !canManage });
  const labels = useMemo<PathLabelOptions>(() => {
    const items: Record<string, string> = {};
    draft.auth.forEach((scheme, index) => {
      items[`auth.${index}`] =
        scheme.id.trim() || t("authSchemes.untitled", { count: index + 1 });
    });
    draft.sources.forEach((source, index) => {
      items[`sources.${index}`] =
        source.name.trim() || t("sources.untitled", { count: index + 1 });
      if (source.type === "native" || source.type === "mcp") return;
      source.credentials.forEach((credential, credentialIndex) => {
        const at = `sources.${index}.credentials.${credentialIndex}`;
        items[at] =
          credential.secret ||
          t("credentials.untitled", { count: credentialIndex + 1 });
      });
      source.operations.forEach((operation, operationIndex) => {
        const at = `sources.${index}.operations.${operationIndex}`;
        items[at] =
          operation.name ||
          t("operations.untitled", { count: operationIndex + 1 });
      });
    });
    (draft.tests ?? []).forEach((test, index) => {
      items[`tests.${index}`] = test.operation || `#${index + 1}`;
    });
    return { items };
  }, [draft.auth, draft.sources, draft.tests, t]);

  useEffect(() => {
    if (issueFocusTick === 0 || Object.keys(issues).length === 0) return;
    document.getElementById(ISSUE_SUMMARY_ID)?.focus();
  }, [issueFocusTick, issues]);

  function focusIssues() {
    setIssueFocusTick((value) => value + 1);
  }

  function applyDraft(next: ToolboxDraft) {
    setDraft(next);
    setSaved(false);
    setIssues({});
    setValidation(undefined);
    setFailure(undefined);
  }

  function changeSources(sources: SourceDraft[]) {
    applyDraft({ ...draft, sources });
  }

  function changeAuth(auth: AuthSchemeDraft[]) {
    applyDraft({ ...draft, auth });
  }

  function changeTab(next: string) {
    const params = new URLSearchParams(searchString);
    const query = writeParam(params, "tab", next);
    router.replace(withQuery(pathname, query), { scroll: false });
  }

  function changeOperationSelection(value: string | undefined) {
    const params = new URLSearchParams(searchString);
    const query = writeParam(params, "op", value ?? null);
    router.replace(withQuery(pathname, query), { scroll: false });
  }

  function applyImportedDetail(saved: Toolbox.Detail) {
    const next = toDraft(saved.spec);
    setLoaded(saved);
    setDraft(next);
    setBaseline(next);
    setExpected((current) => afterDraftSave(current, saved));
    setIssues({});
    setConflict(undefined);
    setValidation(undefined);
    setFailure(undefined);
    setSaved(true);
    setEditorRevision((value) => value + 1);
    invalidate("toolbox.list");
    invalidate(`toolbox:${saved.id}`);
  }

  function showConflict(parsed: Toolbox.Conflict) {
    setConflict(parsed);
    setIssues(toIssues(parsed.fields));
    setFailure(tEditor("conflict.title"));
    focusIssues();
  }

  function showFailure(cause: unknown) {
    const parsed = conflictFromFailure(cause);
    if (parsed) {
      setConflict(parsed);
      setIssues(toIssues(parsed.fields));
      setFailure(errorMessage(cause));
      focusIssues();
      return;
    }
    const mapped = mapError(cause);
    setIssues(mapped.issues);
    setFailure(mapped.message);
    if (Object.keys(mapped.issues).length > 0) focusIssues();
  }

  async function handleSave() {
    if (!canManage || pending || deleteAction.pending) return;
    const found = toInput(draft);
    if ("issues" in found) {
      setIssues(found.issues);
      setFailure(undefined);
      focusIssues();
      return;
    }
    setIssues({});
    setFailure(undefined);
    setBusyKind("save");
    const done = await runDetailed(() =>
      loaded
        ? client.toolbox.update(loaded.id, {
            ...found.input,
            expectedDraftVersion: expected.draftVersion,
          })
        : client.toolbox.create(found.input),
    );
    setBusyKind(undefined);
    if ("failure" in done) {
      showFailure(done.failure);
      return;
    }
    setConflict(undefined);
    setValidation(undefined);
    setSaved(true);
    invalidate("toolbox.list");
    if (loaded) {
      const nextDraft = mergeSavedOpenApi(draft, done.value.spec);
      setDraft(nextDraft);
      setBaseline(nextDraft);
      setLoaded(done.value);
      setExpected((current) => afterDraftSave(current, done.value));
      invalidate(`toolbox:${done.value.id}`);
      return;
    }
    setBaseline(draft);
    router.push(`/toolboxes/${done.value.id}`);
  }

  async function handleValidate() {
    if (!loaded || !canManage || pending || deleteAction.pending) return;
    let target = loaded;
    if (guard.dirty) {
      const found = toInput(draft);
      if ("issues" in found) {
        setIssues(found.issues);
        setFailure(undefined);
        focusIssues();
        return;
      }
      setIssues({});
      setFailure(undefined);
      setValidation(undefined);
      setBusyKind("validate");
      const savedResult = await runDetailed(() =>
        client.toolbox.update(loaded.id, {
          ...found.input,
          expectedDraftVersion: expected.draftVersion,
        }),
      );
      if ("failure" in savedResult) {
        setBusyKind(undefined);
        showFailure(savedResult.failure);
        return;
      }
      target = savedResult.value;
      setLoaded(target);
      setExpected((current) => afterDraftSave(current, target));
      const nextDraft = mergeSavedOpenApi(draft, target.spec);
      setDraft(nextDraft);
      setBaseline(nextDraft);
      setSaved(true);
      setConflict(undefined);
      invalidate("toolbox.list");
      invalidate(`toolbox:${target.id}`);
    } else {
      setIssues({});
      setFailure(undefined);
      setValidation(undefined);
      setBusyKind("validate");
    }
    const result = await runDetailed(() => client.toolbox.validate(target.id));
    setBusyKind(undefined);
    if ("failure" in result) {
      showFailure(result.failure);
      return;
    }
    setFailure(undefined);
    setValidation(result.value);
  }

  function applyReviewDetail(saved: Toolbox.Detail) {
    const next = toDraft(saved.spec);
    setLoaded(saved);
    if (!guard.dirty) {
      setDraft(next);
      setBaseline(next);
    }
    setExpected((current) => afterPublishedChange(current, saved));
    setConflict(undefined);
    setIssues({});
    setFailure(undefined);
    invalidate("toolbox.list");
    invalidate(`toolbox:${saved.id}`);
    invalidate("review.queue");
  }

  function applyReviewRecord(record: ToolboxReview.Record) {
    setLoaded((current) =>
      current
        ? { ...current, reviewState: record.state, review: record }
        : current,
    );
    setConflict(undefined);
    setIssues({});
    setFailure(undefined);
    invalidate("toolbox.list");
    invalidate(`toolbox:${record.toolboxID}`);
    invalidate("review.queue");
  }

  function reloadFromConflict(current: Toolbox.Detail) {
    const next = toDraft(current.spec);
    setLoaded(current);
    setDraft(next);
    setBaseline(next);
    setExpected({
      draftVersion: current.draftVersion,
      publishedVersion: current.publishedVersion,
    });
    setIssues({});
    setConflict(undefined);
    setValidation(undefined);
    setSaved(false);
    setFailure(undefined);
    setEditorRevision((value) => value + 1);
    setReloads((value) => value + 1);
    invalidate("toolbox.list");
    invalidate(`toolbox:${current.id}`);
  }

  async function handleDelete() {
    if (!loaded || !canManage) return false;
    setDeleteError(undefined);
    const done = await deleteAction.runDetailed(() =>
      client.toolbox.remove(loaded.id),
    );
    if ("failure" in done) {
      setDeleteError(errorMessage(done.failure));
      return false;
    }
    setBaseline(draft);
    invalidate("toolbox.list");
    invalidate(`toolbox:${loaded.id}`);
    router.push("/toolboxes");
    return true;
  }

  async function handleExport(id: string, version: number, name: string) {
    setExportError(undefined);
    setExporting(true);
    await manifestApi
      .export(id, version, `${name}.json`)
      .then(({ blob, filename }) => downloadFile(blob, filename))
      .catch((cause: unknown) => setExportError(mapError(cause).message));
    setExporting(false);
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

  const tabCounts = validation ? validationTabCounts(validation.errors) : {};
  const busy = pending || deleteAction.pending;

  const saveState: SaveState =
    pending && busyKind === "save"
      ? "saving"
      : failure
        ? "error"
        : guard.dirty
          ? "dirty"
          : saved
            ? "saved"
            : "clean";

  const status = statusParts(user, loaded)
    .map((part) =>
      tEditor(`status.${part}`, { version: loaded?.publishedVersion ?? 0 }),
    )
    .concat(loaded && !draft.enabled ? [tEditor("status.disabled")] : [])
    .join(" · ");

  const health = loaded ? (
    <>
      {(loaded.reviewState === "pending" ||
        loaded.reviewState === "rejected") && (
        <StatusBadge kind="toolboxReview" value={loaded.reviewState} />
      )}
      {!draft.enabled && (
        <Badge variant="light" color="gray">
          {tEditor("meta.disabled")}
        </Badge>
      )}
    </>
  ) : undefined;

  const next = primaryAction({
    user,
    detail: loaded,
    dirty: guard.dirty,
    canManage,
  });
  // Publishing and submitting start here; deciding a review happens beside the draft in the Release tab.
  const primary =
    next === "save"
      ? {
          label: tActions("saveDraft"),
          submit: true,
          loading: pending && busyKind === "save",
          disabled: busy,
        }
      : next === "publish" || next === "submit"
        ? {
            label: tActions(next),
            onClick: () => setReleasing(next),
            disabled: busy,
          }
        : next && tab !== "versions"
          ? {
              label: tActions(next),
              onClick: () => changeTab("versions"),
              disabled: busy,
            }
          : undefined;
  // What the header is not offering is still on the draft: publishing it again, or past a waiting review.
  const draftActions =
    !loaded || guard.dirty || busy
      ? []
      : [
          ...(next !== "publish" && canDirectPublish(user, loaded)
            ? [
                {
                  key: "publish",
                  label: tReview(
                    hashMatchState(loaded) === "matches"
                      ? "publishAgain"
                      : "publishNow",
                  ),
                  onClick: () => setReleasing("publish"),
                },
              ]
            : []),
          ...(next !== "submit" && !isAdmin(user) && canSubmit(user, loaded)
            ? [
                {
                  key: "submit",
                  label: tReview("submit"),
                  onClick: () => setReleasing("submit"),
                },
              ]
            : []),
        ];

  const menu = loaded
    ? {
        export: {
          label:
            loaded.publishedVersion === null
              ? tActions("export")
              : tActions("exportVersion", { version: loaded.publishedVersion }),
          disabled: loaded.publishedVersion === null || exporting,
          disabledReason:
            loaded.publishedVersion === null
              ? tActions("exportUnpublished")
              : undefined,
          onClick: () => {
            if (loaded.publishedVersion !== null)
              void handleExport(
                loaded.id,
                loaded.publishedVersion,
                loaded.spec.name,
              );
          },
        },
        copy: mayBuild(user)
          ? {
              label: tFork("action"),
              disabled: busy,
              onClick: () => setForkOpen(true),
            }
          : undefined,
        delete: canManage
          ? {
              label: tActions("delete"),
              disabled: busy,
              onClick: () => {
                setDeleteError(undefined);
                setDeleteOpen(true);
              },
            }
          : undefined,
      }
    : undefined;

  const publishedLabel =
    conflict?.current.publishedVersion === null ||
    conflict?.current.publishedVersion === undefined
      ? tEditor("meta.unpublished")
      : `v${conflict.current.publishedVersion}`;

  const contents = {
    general: (
      <GeneralPanel
        draft={draft}
        issues={issues}
        readOnly={!canManage}
        prefixEditable={isNew && canManage}
        onChange={(patch) => applyDraft({ ...draft, ...patch })}
      />
    ),
    sources: (
      <SourcesPanel
        sources={draft.sources}
        issues={issues}
        readOnly={!canManage}
        secretNames={secretNames}
        toolboxID={loaded?.id}
        expectedDraftVersion={expected.draftVersion}
        dirty={guard.dirty}
        onChange={changeSources}
        onSynced={applyImportedDetail}
        onConflict={showConflict}
      />
    ),
    auth: (
      <AuthSchemesPanel
        schemes={draft.auth}
        issues={issues}
        readOnly={!canManage}
        onChange={changeAuth}
      />
    ),
    operations: (
      <Stack gap="md">
        <ProcessDiagrams composites={loaded?.spec.composites ?? []} />
        <OperationsPanel
          sources={draft.sources}
          issues={issues}
          validation={validation}
          labels={labels}
          readOnly={!canManage}
          selected={searchParams.get("op") ?? undefined}
          toolboxID={loaded?.id}
          expectedDraftVersion={expected.draftVersion}
          revision={`${
            loaded
              ? `${loaded.id}:${loaded.draftVersion}:${loaded.draftHash}`
              : "new"
          }:${editorRevision}`}
          dirty={guard.dirty}
          onSelect={changeOperationSelection}
          onChange={changeSources}
          onImported={applyImportedDetail}
          onConflict={showConflict}
        />
      </Stack>
    ),
    test: (
      <TestPanel
        toolboxID={loaded?.id}
        draft={draft}
        lastTest={loaded?.lastTest ?? null}
        canManage={canManage}
        dirty={guard.dirty}
        issues={issues}
        onTestsChange={(tests) => applyDraft({ ...draft, tests })}
      />
    ),
    versions: (
      <ToolboxRelease
        detail={loaded}
        user={user}
        expected={expected}
        dirty={guard.dirty}
        busy={pending || deleteAction.pending}
        onDetailChange={applyReviewDetail}
        onReviewChange={applyReviewRecord}
        onConflict={showConflict}
        onNavigate={guard.onNavigate}
        draftActions={draftActions}
      />
    ),
    changes: loaded && (
      <ToolboxChanges
        detail={loaded}
        user={user}
        onDetailChange={applyReviewDetail}
      />
    ),
    agents: loaded && (
      <ToolboxAgentsPanel detail={loaded} onNavigate={guard.onNavigate} />
    ),
    settings: loaded && (
      <SettingsPanel
        detail={loaded}
        user={user}
        onDetailChange={applyReviewDetail}
      />
    ),
  };

  const validateButton = (
    <Group justify="flex-end">
      <Button
        type="button"
        variant="default"
        onClick={() => void handleValidate()}
        disabled={!loaded || !canManage || busy}
        loading={pending && busyKind === "validate"}
        title={
          !loaded
            ? tEditor("validateNeedsSave")
            : !canManage
              ? tEditor("ownerHint")
              : undefined
        }
      >
        {tActions("validate")}
      </Button>
    </Group>
  );
  const section = (
    value: keyof typeof contents,
    count?: number,
  ): WorkbenchSection => ({
    value,
    label: tTabs(value),
    count,
    content: kept.slot(value),
  });
  const build = (value: "general" | "sources" | "auth" | "operations") => {
    const entry = section(value, tabCounts[value]);
    return {
      ...entry,
      content: (
        <Stack gap="md">
          {validateButton}
          {entry.content}
        </Stack>
      ),
    };
  };

  return (
    <>
      <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
        <WorkbenchFrame
          width="toolbox"
          title={
            draft.name.trim() ||
            (loaded ? tEditor("untitled") : tEditor("newTitle"))
          }
          breadcrumbs={
            <Anchor
              component={Link}
              href="/toolboxes"
              size="sm"
              onNavigate={guard.onNavigate}
            >
              {tEditor("breadcrumb")}
            </Anchor>
          }
          health={health}
          status={status}
          saveStatus={{ state: saveState, error: failure }}
          primary={primary}
          menu={menu}
          tabs={{
            value: tab,
            onChange: changeTab,
            groups: {
              build: [
                build("general"),
                build("sources"),
                build("auth"),
                build("operations"),
              ],
              test: [section("test", tabCounts.test)],
              release: loaded
                ? [section("versions"), section("changes")]
                : undefined,
              operate: loaded ? [section("agents")] : undefined,
              settings: loaded ? [section("settings")] : undefined,
            },
          }}
          notices={
            (conflict ||
              (loaded && !canManage) ||
              exportError ||
              validation ||
              Object.keys(issues).length > 0) && (
              <Stack gap="md">
                {conflict && (
                  <Alert
                    color="red"
                    title={tEditor("conflict.title")}
                    icon={<IconAlertTriangle size={18} aria-hidden />}
                  >
                    <Stack gap="sm">
                      <Text size="sm">
                        {tEditor("conflict.hint", {
                          draft: conflict.current.draftVersion,
                          published: publishedLabel,
                        })}
                      </Text>
                      <Button
                        size="xs"
                        variant="default"
                        w="fit-content"
                        onClick={() => setReloadOpen(true)}
                      >
                        {tEditor("conflict.reload")}
                      </Button>
                    </Stack>
                  </Alert>
                )}
                {loaded && !canManage && (
                  <Alert color="yellow" title={tEditor("readOnlyTitle")}>
                    <Text size="sm">{readOnlyHint}</Text>
                  </Alert>
                )}
                {exportError && (
                  <Alert color="red" role="alert">
                    <Text size="sm">{exportError}</Text>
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
              </Stack>
            )
          }
        />
        {kept.portals(contents)}
      </form>
      <ConfirmModal
        opened={reloadOpen}
        onClose={() => setReloadOpen(false)}
        onConfirm={() => {
          if (conflict) reloadFromConflict(conflict.current);
          return true;
        }}
        title={tEditor("conflict.reloadTitle")}
        confirmLabel={tEditor("conflict.reloadConfirm")}
      >
        <Text size="sm">{tEditor("conflict.reloadBody")}</Text>
      </ConfirmModal>
      {loaded && releasing && (
        <PublishDialog
          mode={releasing}
          detail={loaded}
          expected={expected}
          onClose={() => setReleasing(undefined)}
          onDetailChange={applyReviewDetail}
          onReviewChange={applyReviewRecord}
          onConflict={showConflict}
        />
      )}
      {loaded && (
        <ForkModal
          opened={forkOpen}
          detail={loaded}
          onClose={() => setForkOpen(false)}
          onForked={(forked) => {
            setForkOpen(false);
            invalidate("toolbox.list");
            router.push(`/toolboxes/${forked.id}`);
          }}
        />
      )}
      <ConfirmModal
        opened={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title={tDelete("title")}
        confirmLabel={tDelete("confirm")}
        pending={deleteAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {tDelete("body", { name: loaded?.spec.name ?? "" })}
          </Text>
          {deleteError && (
            <Alert color="red" role="alert">
              <Text size="sm">{deleteError}</Text>
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
    </>
  );
}
