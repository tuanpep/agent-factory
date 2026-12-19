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
import { IconAlertTriangle, IconGitFork, IconTrash } from "@tabler/icons-react";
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

import { useAuth } from "@/app/_components/auth/auth-context";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { EditorPage } from "@/app/_components/editor-page";
import { FieldIssueSummary } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { SectionTabs } from "@/app/_components/section-tabs";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { StatusBadge } from "@/app/_components/status-badge";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import {
  issueRows,
  toIssues,
  type Issues,
  type PathLabelOptions,
} from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { AuthSchemesPanel } from "./auth-schemes-panel";
import { ChangesPanel } from "../changes/changes-panel";
import { ForkModal } from "../fork-modal";
import { SettingsPanel } from "../settings/settings-panel";
import { GeneralPanel } from "./general-panel";
import { OperationsPanel } from "./operations-panel";
import { SourcesPanel } from "./sources-panel";
import { canMaintainToolbox } from "../../_lib/settings";
import { parseToolboxTab, validationTabCounts } from "../../_lib/tabs";
import { TestPanel } from "../test/test-panel";
import { hashMatchState } from "../../_lib/toolbox-diff";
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
import { VersionsPanel } from "../versions/versions-panel";

const ISSUE_SUMMARY_ID = "field-issues";

const loadSecrets = () => client.secret.list();

function ValidationAlert({
  validation,
  labels,
}: {
  validation: Toolbox.Validation;
  labels: PathLabelOptions;
}) {
  const t = useTranslations("Toolboxes.validation");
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
  const rows = issueRows(toIssues(validation.errors), labels);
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
  const badge = (count: number | undefined) =>
    count ? (
      <Badge size="sm" variant="light" color="red">
        {count}
      </Badge>
    ) : undefined;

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

  const matchState = loaded ? hashMatchState(loaded) : undefined;
  const meta = loaded ? (
    <Group gap="xs" wrap="wrap">
      {loaded.publishedVersion === null ? (
        <StatusBadge kind="projection" value="unpublished" />
      ) : (
        <Group gap={4} wrap="nowrap">
          <StatusBadge kind="projection" value="published" />
          <Text size="sm" fw={500}>
            {tEditor("meta.publishedVersion", {
              version: loaded.publishedVersion,
            })}
          </Text>
        </Group>
      )}
      {matchState && <StatusBadge kind="projection" value={matchState} />}
      {loaded.reviewState ? (
        <StatusBadge kind="toolboxReview" value={loaded.reviewState} />
      ) : (
        <Text size="sm" c="dimmed">
          {tEditor("meta.noReview")}
        </Text>
      )}
      <Badge variant="light" color={draft.enabled ? "green" : "gray"}>
        {tEditor(draft.enabled ? "meta.enabled" : "meta.disabled")}
      </Badge>
    </Group>
  ) : undefined;

  const publishedLabel =
    conflict?.current.publishedVersion === null ||
    conflict?.current.publishedVersion === undefined
      ? tEditor("meta.unpublished")
      : `v${conflict.current.publishedVersion}`;

  return (
    <EditorPage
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
      meta={meta}
      actions={
        loaded ? (
          <Group gap="sm" wrap="wrap">
            <Button
              variant="default"
              leftSection={<IconGitFork size={16} aria-hidden />}
              onClick={() => setForkOpen(true)}
              disabled={pending || deleteAction.pending}
            >
              {tFork("action")}
            </Button>
            {canManage && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} aria-hidden />}
                onClick={() => {
                  setDeleteError(undefined);
                  setDeleteOpen(true);
                }}
                disabled={pending || deleteAction.pending}
              >
                {tActions("delete")}
              </Button>
            )}
          </Group>
        ) : undefined
      }
    >
      <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
        <Stack gap="xl">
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
          <SectionTabs
            ariaLabel={tTabs("label")}
            value={tab}
            onChange={changeTab}
            items={[
              {
                value: "general",
                label: tTabs("general"),
                badge: badge(tabCounts.general),
                content: (
                  <GeneralPanel
                    draft={draft}
                    issues={issues}
                    readOnly={!canManage}
                    prefixEditable={isNew && canManage}
                    onChange={(patch) => applyDraft({ ...draft, ...patch })}
                  />
                ),
              },
              {
                value: "auth",
                label: tTabs("auth"),
                badge: badge(tabCounts.auth),
                content: (
                  <AuthSchemesPanel
                    schemes={draft.auth}
                    issues={issues}
                    readOnly={!canManage}
                    onChange={changeAuth}
                  />
                ),
              },
              {
                value: "sources",
                label: tTabs("sources"),
                badge: badge(tabCounts.sources),
                content: (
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
              },
              {
                value: "operations",
                label: tTabs("operations"),
                badge: badge(tabCounts.operations),
                content: (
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
                ),
              },
              {
                value: "test",
                label: tTabs("test"),
                badge: badge(tabCounts.test),
                content: (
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
              },
              {
                value: "versions",
                label: tTabs("versions"),
                badge: badge(tabCounts.versions),
                content: (
                  <VersionsPanel
                    detail={loaded}
                    user={user}
                    expected={expected}
                    dirty={guard.dirty}
                    busy={pending || deleteAction.pending}
                    onDetailChange={applyReviewDetail}
                    onReviewChange={applyReviewRecord}
                    onConflict={showConflict}
                    onNavigate={guard.onNavigate}
                  />
                ),
              },
              {
                value: "changes",
                label: tTabs("changes"),
                content: loaded ? (
                  <ChangesPanel
                    detail={loaded}
                    user={user}
                    onDetailChange={applyReviewDetail}
                  />
                ) : (
                  <FormSection id="changes" title={tTabs("changes")}>
                    <Text size="sm" c="dimmed">
                      {t("changes.saveFirst")}
                    </Text>
                  </FormSection>
                ),
              },
              {
                value: "settings",
                label: tTabs("settings"),
                content: loaded ? (
                  <SettingsPanel
                    detail={loaded}
                    user={user}
                    onDetailChange={applyReviewDetail}
                  />
                ) : (
                  <FormSection id="settings" title={tTabs("settings")}>
                    <Text size="sm" c="dimmed">
                      {t("settings.saveFirst")}
                    </Text>
                  </FormSection>
                ),
              },
            ]}
          />
          <StickyActionBar>
            <SaveStatus state={saveState} error={failure} />
            <Group gap="sm" wrap="wrap">
              <Button
                type="button"
                variant="default"
                onClick={() => void handleValidate()}
                disabled={
                  !loaded || !canManage || pending || deleteAction.pending
                }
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
              <Button
                type="submit"
                disabled={
                  !canManage ||
                  pending ||
                  deleteAction.pending ||
                  (!isNew && !guard.dirty)
                }
                loading={pending && busyKind === "save"}
              >
                {tActions("saveDraft")}
              </Button>
            </Group>
          </StickyActionBar>
        </Stack>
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
    </EditorPage>
  );
}
