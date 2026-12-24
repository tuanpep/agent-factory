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
  Textarea,
  Title,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import type { Agent } from "@xone/contracts/agent";
import { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconDownload } from "@tabler/icons-react";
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
import { DeleteButton } from "@/app/_components/delete-button";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
  useFieldLabels,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import {
  SectionPanels,
  SectionTabList,
  SectionTabsRoot,
  type SectionTabItem,
} from "@/app/_components/section-tabs";
import { StatusBadge } from "@/app/_components/status-badge";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import { client } from "@/app/_lib/client";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import { fieldLabel, type Issues } from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  agentPathLabels,
  emptyDraft,
  toDraft,
  outputIssues,
  toInput,
  type AgentDraft,
} from "../_lib/agent-form";
import {
  fetchAgentDraft,
  fetchAgentVersions,
  hasUnpublishedChanges,
  parseAgentEditorTab,
  saveAgentDraft,
} from "../_lib/history";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest } from "../_lib/manifest";
import {
  BasicsSection,
  ModelSection,
  PermissionsSection,
  PromptSection,
  ReferencesSection,
  ToolsSection,
} from "./agent-sections";
import { McpPanel } from "./mcp-panel";
import { AgentPreviewPanel } from "./agent-preview-panel";
import { ScoresPanel } from "./scores-panel";
import { AgentTestsPanel } from "./tests-panel";
import { AgentTestPanel } from "./agent-test-panel";
import { useDraftSession } from "./use-draft-session";
import { InputSection } from "./input-section";
import { OutputSection } from "./output-section";
import { RoutingSection } from "./routing-section";
import { TriggersPanel } from "./triggers-panel";
import { AgentMemoryPanel } from "./agent-memory-panel";
import { MemorySettingsSection } from "./memory-section";
import { AgentVersionsPanel } from "./versions-panel";
import classes from "./agent-editor.module.css";

export type AgentDetail = AgentSpec.Detail & {
  effective?: Agent.Effective;
};

export type AgentEditorProps = {
  detail?: AgentDetail;
  draftRecord?: AgentSpec.Draft;
  items: Registry.Summary[];
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  providers: Provider.Info[];
  readOnly?: boolean;
  onReload?: () => void;
};

/** Controlled P3 agent editor with ordered references, tools, rules and saved effective config. */
export function AgentEditor({
  detail,
  draftRecord,
  items,
  agents,
  toolboxes,
  providers,
  readOnly = false,
  onReload,
}: AgentEditorProps) {
  const t = useTranslations("Agents");
  const tCommon = useTranslations("Common");
  const tRules = useTranslations("Rules");
  const user = useOptionalAuth()?.user ?? { id: "", role: "admin" as const };
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const id = detail?.spec.id ?? draftRecord?.agentID;
  const changeApi = useMemo<ChangeRequestsApi>(
    () => ({
      list: () => client.agent.changes(id ?? ""),
      open: (input) => client.agent.openChange(id ?? "", input),
      update: (changeID, input) => client.agent.updateChange(id ?? "", changeID, input as never),
      submit: (changeID, input) => client.agent.submitChange(id ?? "", changeID, input),
      approve: (changeID, input) => client.agent.approveChange(id ?? "", changeID, input),
      reject: (changeID, input) => client.agent.rejectChange(id ?? "", changeID, input),
      rebase: (changeID, input) => client.agent.rebaseChange(id ?? "", changeID, input),
    }),
    [id],
  );
  const versioned = detail !== undefined;
  const tab = parseAgentEditorTab(searchParams.get("tab"), versioned);
  const showTestAside =
    useMediaQuery("(min-width: 75em)") &&
    Boolean(id && versioned && tab === "editor");
  const initialSpec = draftRecord?.spec ?? detail?.spec;
  const [draft, setDraft] = useState<AgentDraft>(() =>
    initialSpec ? toDraft(initialSpec) : emptyDraft(),
  );
  const [baseline, setBaseline] = useState<AgentDraft>(() =>
    initialSpec ? toDraft(initialSpec) : emptyDraft(),
  );
  const [release, setRelease] = useState<{
    revision?: number;
    hash?: string;
    labels?: Record<string, number>;
  }>(() =>
    draftRecord
      ? {
          revision: draftRecord.revision,
          hash: draftRecord.hash,
          labels: draftRecord.labels ?? {},
        }
      : {},
  );
  const [serverErrors, setServerErrors] = useState<AgentSpec.FieldError[]>(
    () => draftRecord?.errors ?? detail?.errors ?? [],
  );
  const [changelog, setChangelog] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [saveError, setSaveError] = useState<string>();
  const [conflict, setConflict] = useState<{
    message: string;
    current?: AgentSpec.Draft;
  }>();
  const [reloadOpen, setReloadOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const focusRequest = useRef(false);
  const { pending, runDetailed } = useAction();
  const partIDsKey = items
    .map((item) => item.id)
    .toSorted()
    .join(",");
  const loadPartItems = useCallback(async () => {
    const ids = partIDsKey ? partIDsKey.split(",") : [];
    if (ids.length === 0) return [] as Registry.Item[];
    const registry = client.registry as
      { get?: (itemID: string) => Promise<Registry.Item> } | undefined;
    if (!registry || typeof registry.get !== "function") {
      return [] as Registry.Item[];
    }
    const getItem = registry.get;
    const loaded = await Promise.all(
      ids.map(async (itemID) => {
        try {
          return await getItem(itemID);
        } catch {
          return undefined;
        }
      }),
    );
    return loaded.filter((item): item is Registry.Item => item !== undefined);
  }, [partIDsKey]);
  const partItems = useResource(`registry.items:${partIDsKey}`, loadPartItems);
  const partDetails = partItems.data ?? [];
  const exportAction = useAction();
  const guard = useDirtyGuard(
    { draft, changelog },
    { draft: baseline, changelog: "" },
    { disabled: readOnly },
  );
  // Held here so that the side panel and the Test tab show one session, and switching tabs loses nothing.
  const testSession = useDraftSession({
    agentID: versioned ? id : undefined,
    revision: release.revision,
    dirty: guard.dirty,
  });
  const hasRelease = release.hash !== undefined;
  const loadVersions = useCallback(
    () =>
      id && hasRelease
        ? fetchAgentVersions(id)
        : Promise.resolve<AgentSpec.VersionSummary[] | undefined>(undefined),
    [id, hasRelease],
  );
  const versionsKey =
    id && hasRelease
      ? `agent:${id}:versions`
      : `agent:pending:${id ?? "new"}:versions`;
  const versions = useResource(versionsKey, loadVersions);
  const unpublishedChanges = hasUnpublishedChanges(
    release.hash,
    versions.data,
    release.labels,
  );

  useEffect(() => {
    if (!focusRequest.current) return;
    focusRequest.current = false;
    focusFirstInvalid(issues);
  }, [issues]);

  const update = (patch: Partial<AgentDraft>) => {
    setDraft((last) => ({ ...last, ...patch }));
    setSaved(false);
    setSaveError(undefined);
  };

  const updateChangelog = (next: string) => {
    setChangelog(next);
    setSaved(false);
    setSaveError(undefined);
  };

  function changeTab(next: string) {
    const params = new URLSearchParams(searchString);
    const query = writeParam(params, "tab", next === "editor" ? null : next);
    router.replace(withQuery(pathname, query), { scroll: false });
  }

  const ruleMessages = {
    tool: tRules("issues.tool"),
    duplicate: tRules("issues.duplicate"),
  };

  function applyRelease(record: AgentSpec.Draft) {
    setRelease({
      revision: record.revision,
      hash: record.hash,
      labels: record.labels ?? {},
    });
    setServerErrors(record.errors ?? []);
  }

  const outputMessages = {
    fieldName: t("outputs.issues.fieldName"),
    duplicateField: t("outputs.issues.duplicateField"),
    preservedField: t("outputs.issues.preservedField"),
    options: t("outputs.issues.options"),
    schemaRoot: t("outputs.issues.schemaRoot"),
    schema: t("outputs.issues.schema"),
    fileName: t("outputs.issues.fileName"),
    duplicateFile: t("outputs.issues.duplicateFile"),
  };

  /** A test runs the saved draft, so refuse while the edited outputs could not be saved. */
  function testBlocker() {
    const found = outputIssues(draft, outputMessages);
    const [first] = Object.entries(found);
    setIssues((last) => ({
      ...Object.fromEntries(
        Object.entries(last).filter(([path]) => !path.startsWith("io.output.")),
      ),
      ...found,
    }));
    if (!first) return undefined;
    focusRequest.current = true;
    return t("outputs.testBlocked", {
      field: fieldLabel(first[0], labels),
      message: first[1],
    });
  }

  async function submit() {
    if (readOnly || pending || conflict) return;
    const found = toInput(
      draft,
      ruleMessages,
      versioned ? "" : changelog,
      outputMessages,
    );
    if ("issues" in found) {
      focusRequest.current = true;
      setIssues(found.issues);
      setSaveError(undefined);
      return;
    }
    setIssues({});
    setSaveError(undefined);
    if (id) {
      const result = await runDetailed(() =>
        saveAgentDraft(id, found.input, release.revision),
      );
      if ("failure" in result) {
        const foundConflict = conflictOf(result.failure);
        if (foundConflict) {
          const parsed = AgentSpec.Draft.safeParse(foundConflict.current);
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
      const savedDraft = result.value;
      const next = toDraft(savedDraft.spec);
      setDraft(next);
      setBaseline(next);
      applyRelease(savedDraft);
      setChangelog("");
      setSaved(true);
      setConflict(undefined);
      setSaveError(undefined);
      invalidate("agent");
      onReload?.();
      return;
    }
    const result = await runDetailed(() => client.agent.create(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setSaveError(mapped.message);
      if (Object.keys(mapped.issues).length > 0) {
        focusRequest.current = true;
        setIssues(mapped.issues);
      }
      return;
    }
    setChangelog("");
    invalidate("agent");
    router.push(`/agents/${result.value.id}`);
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
    if (!id || !detail || exportAction.pending) return;
    setExportError(undefined);
    const result = await exportAction.runDetailed(() =>
      manifestApi.export(id, undefined, `${detail.spec.name}.yaml`),
    );
    if ("failure" in result) {
      setExportError(errorMessage(result.failure));
      return;
    }
    downloadManifest(result.value.blob, result.value.filename);
  }

  async function remove() {
    if (!id) return false;
    const result = await runDetailed(() => client.agent.remove(id));
    if ("failure" in result) {
      setSaveError(errorMessage(result.failure));
      return false;
    }
    invalidate("agent");
    router.push("/agents");
    return true;
  }

  async function applyReload(): Promise<boolean> {
    let current = conflict?.current;
    if (!current && id) {
      try {
        current = await fetchAgentDraft(id);
      } catch (cause) {
        setSaveError(errorMessage(cause));
        return false;
      }
    }
    if (current) {
      const next = toDraft(current.spec);
      setDraft(next);
      setBaseline(next);
      applyRelease(current);
    }
    setConflict(undefined);
    setIssues({});
    setSaveError(undefined);
    setChangelog("");
    setSaved(false);
    onReload?.();
    return true;
  }

  /** Unsaved edits are only dropped after the builder confirms. */
  function reloadDraft() {
    if (guard.dirty) setReloadOpen(true);
    else void applyReload();
  }

  const ofKind = (kind: Registry.Kind) =>
    items.filter((item) => item.kind === kind);
  const labels = useFieldLabels(
    agentPathLabels(draft, {
      prompts: ofKind("prompt"),
      policies: ofKind("policy"),
      guardrails: ofKind("guardrail"),
      skills: ofKind("skill"),
      subagents: agents.map(({ spec }) => ({ id: spec.id, name: spec.name })),
      toolboxes,
    }),
  );
  labels.items = {
    ...labels.items,
    "io.output.schema": t("outputs.resultSchema"),
    "io.output.files": t("outputs.files"),
    "io.output.filenameTemplate": t("outputs.filenameTemplate"),
  };
  const fieldDisabled = readOnly || pending;
  const saveState: SaveState = pending
    ? "saving"
    : saveError || conflict
      ? "error"
      : guard.dirty
        ? "dirty"
        : saved
          ? "saved"
          : "clean";

  const editorFields = (
    <>
      <BasicsSection
        draft={draft}
        onChange={update}
        issues={issues}
        disabled={fieldDisabled}
      />
      <PromptSection
        draft={draft}
        onChange={update}
        issues={issues}
        prompts={ofKind("prompt")}
        partItems={partDetails}
        disabled={fieldDisabled}
      />
      <InputSection
        draft={draft}
        onChange={update}
        issues={issues}
        disabled={fieldDisabled}
      />
      <OutputSection
        draft={draft}
        onChange={update}
        issues={issues}
        disabled={fieldDisabled}
      />
      <ModelSection
        draft={draft}
        onChange={update}
        issues={issues}
        providers={providers}
        disabled={fieldDisabled}
      />
      <RoutingSection
        draft={draft}
        onChange={update}
        issues={issues}
        prompts={ofKind("prompt")}
        disabled={fieldDisabled}
      />
      <ToolsSection
        draft={draft}
        onChange={update}
        issues={issues}
        toolboxes={toolboxes}
        disabled={fieldDisabled}
      />
      <ReferencesSection
        draft={draft}
        onChange={update}
        issues={issues}
        items={items}
        partItems={partDetails}
        agents={agents}
        selfID={id}
        disabled={fieldDisabled}
      />
      <PermissionsSection
        draft={draft}
        onChange={update}
        issues={issues}
        disabled={fieldDisabled}
      />
      {!versioned && (
        <MemorySettingsSection
          draft={draft}
          onChange={update}
          issues={issues}
          disabled={fieldDisabled}
        />
      )}
      {!readOnly && !versioned && (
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

  const tabItems: SectionTabItem[] | undefined = versioned
    ? [
        {
          value: "editor",
          label: t("tabs.editor"),
          content: <Stack gap="xl">{editorFields}</Stack>,
        },
        {
          value: "tests",
          label: t("tabs.tests"),
          content: id ? (
            <AgentTestsPanel
              agentID={id}
              readOnly={readOnly}
              draftBlocker={testBlocker}
            />
          ) : null,
        },
        {
          value: "test",
          label: t("tabs.test"),
          content: id ? (
            <AgentTestPanel
              session={testSession}
              blocker={testBlocker}
              onReload={reloadDraft}
            />
          ) : null,
        },
        {
          value: "versions",
          label: t("tabs.versions"),
          content: id ? (
            <AgentVersionsPanel
              agentID={id}
              labels={release.labels}
              revision={release.revision}
              dirty={guard.dirty}
              readOnly={readOnly}
              onDraftChange={applyRelease}
              name={detail?.spec.name}
            />
          ) : null,
        },
        {
          value: "changes",
          label: t("tabs.changes"),
          content: id ? (
            <ChangeRequestsPanel
              cacheKey={`agent:${id}:changes`}
              api={changeApi}
              user={user}
              maintainers={detail?.maintainers ?? []}
              defaultBaseVersion={release.labels?.latest ?? release.labels?.production ?? 1}
            />
          ) : null,
        },
        {
          value: "maintainers",
          label: t("tabs.maintainers"),
          content: id ? (
            <MaintainersPanel
              maintainers={detail?.maintainers ?? draftRecord?.maintainers ?? []}
              user={user}
              onSave={async (maintainers) => {
                const saved = await client.agent.maintainers(id, { maintainers });
                onReload?.();
                return saved.maintainers ?? [];
              }}
            />
          ) : null,
        },
        {
          value: "scores",
          label: t("tabs.scores"),
          content: id ? (
            <ScoresPanel
              agentID={id}
              spec={detail.spec}
              readOnly={readOnly}
            />
          ) : null,
        },
        {
          value: "triggers",
          label: t("tabs.triggers"),
          content: id ? (
            <TriggersPanel agentID={id} readOnly={readOnly} />
          ) : null,
        },
        {
          value: "memory",
          label: t("tabs.memory"),
          content: (
            <Stack gap="xl">
              <MemorySettingsSection
                draft={draft}
                onChange={update}
                issues={issues}
                disabled={fieldDisabled}
              />
              {id ? (
                <AgentMemoryPanel agentID={id} readOnly={readOnly} />
              ) : null}
            </Stack>
          ),
        },
        {
          value: "effective",
          label: t("tabs.effective"),
          content: (
            <Stack gap="xl">
              {id && detail && (
                <AgentPreviewPanel agentID={id} revision={release.revision} dirty={guard.dirty} allowed={!readOnly} />
              )}
              <EffectiveConfiguration
                effective={detail?.effective}
                saved={Boolean(detail)}
              />
              {id && detail && <McpPanel agentID={id} spec={detail.spec} />}
            </Stack>
          ),
        },
      ]
    : undefined;

  const tabConfig = tabItems && {
    items: tabItems,
    value: tab,
    onChange: changeTab,
    ariaLabel: t("tabs.label"),
  };
  const sectionLinks = [
    { id: "basics", label: t("sections.basics") },
    { id: "prompt", label: t("sections.prompt") },
    { id: "inputs", label: t("inputs.title") },
    { id: "outputs", label: t("outputs.title") },
    { id: "model", label: t("sections.model") },
    { id: "routing", label: t("routing.title") },
    { id: "tools", label: t("sections.tools") },
    { id: "references", label: t("sections.references") },
    { id: "permissions", label: t("sections.permissions") },
  ];
  const content = (
    <>
      <Group className={classes.header} justify="space-between" gap="sm">
        <Group gap="sm" miw={0}>
          <Anchor
            component={Link}
            href="/agents"
            size="sm"
            onNavigate={guard.onNavigate}
          >
            {t("title")}
          </Anchor>
          <Text c="dimmed" aria-hidden>
            /
          </Text>
          <Title order={1}>{detail ? detail.spec.name : t("new")}</Title>
          {detail && (
            <Group gap="xs">
              <StatusBadge
                kind="readiness"
                value={serverErrors.length > 0 ? "broken" : "ready"}
              />
              {release.labels?.production !== undefined && (
                <Text c="dimmed" size="xs">
                  {t("workspace.live", { version: release.labels.production })}
                </Text>
              )}
              {unpublishedChanges && (
                <Badge variant="light" color="yellow">
                  {t("unpublishedChanges")}
                </Badge>
              )}
            </Group>
          )}
        </Group>
        <Group gap="sm">
          {id && detail && (
            <>
              <Button
                type="button"
                variant="default"
                leftSection={<IconDownload size={16} aria-hidden />}
                loading={exportAction.pending}
                disabled={pending}
                onClick={() => void exportManifest()}
              >
                {t("manifest.export")}
              </Button>
              {!readOnly && (
                <DeleteButton
                  name={detail.spec.name}
                  pending={pending}
                  onConfirm={remove}
                />
              )}
            </>
          )}
          {!readOnly && (tab === "editor" || tab === "memory") && (
            <>
              <SaveStatus
                state={saveState}
                error={conflict ? t("conflictTitle") : saveError}
              />
              <Button
                type="submit"
                variant="filled"
                className="studio-touch"
                loading={pending}
                disabled={pending || Boolean(conflict)}
              >
                {tCommon("save")}
              </Button>
            </>
          )}
        </Group>
      </Group>
      <div
        className={classes.workbench}
        data-editor={tab === "editor"}
        data-test={Boolean(id && versioned && tab === "editor")}
      >
        <nav className={classes.sections} aria-label={t("workspace.sections")}>
          {tab === "editor" &&
            sectionLinks.map(({ id, label }) => (
              <Anchor key={id} href={`#${id}`} c="inherit" underline="never">
                {label}
              </Anchor>
            ))}
          {tabConfig && <SectionTabList tabs={tabConfig} />}
        </nav>
        <Stack gap="lg" miw={0} className={classes.fields}>
          {readOnly && (
            <Alert color="blue" title={t("readOnlyTitle")}>
              {t("readOnlyHint")}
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
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  w="fit-content"
                  onClick={() => setReloadOpen(true)}
                >
                  {t("reload")}
                </Button>
              </Stack>
            </Alert>
          )}
          {serverErrors.length > 0 && (
            <Alert color="red" title={t("cannotRun")} role="alert">
              <List size="sm">
                {serverErrors.map((error, index) => (
                  <List.Item key={index}>
                    {fieldLabel(error.path.map(String).join("."), labels)}:{" "}
                    {error.message}
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}
          <FieldIssueSummary issues={issues} labels={labels} />
          {tabItems ? (
            <SectionPanels items={tabItems} />
          ) : (
            <Stack gap="lg">{editorFields}</Stack>
          )}
        </Stack>
        {id && showTestAside && (
          <aside className={classes.test} aria-label={t("test.title")}>
            <AgentTestPanel
              session={testSession}
              side
              blocker={testBlocker}
              onReload={reloadDraft}
            />
          </aside>
        )}
      </div>
    </>
  );

  return (
    <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      {tabConfig ? (
        <SectionTabsRoot tabs={tabConfig}>{content}</SectionTabsRoot>
      ) : (
        content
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
    </form>
  );
}

function EffectiveConfiguration({
  effective,
  saved,
}: {
  effective?: Agent.Effective;
  saved: boolean;
}) {
  const t = useTranslations("Agents.effective");

  if (!effective) {
    return (
      <FormSection
        id="effective"
        title={t("title")}
        description={t("savedOnly")}
      >
        <Text size="sm" c="dimmed">
          {t(saved ? "unavailable" : "unsaved")}
        </Text>
      </FormSection>
    );
  }

  const {
    maxSteps,
    runTokenBudget,
    completionTokenLimit,
    ceiling,
    riskSummary,
  } = effective;
  const riskCount = (
    risk: "read" | "write" | "destructive",
    action: "allow" | "ask" | "deny",
  ) => riskSummary?.[risk][action] ?? 0;
  const riskTotal = (risk: "read" | "write" | "destructive") =>
    riskCount(risk, "allow") + riskCount(risk, "ask") + riskCount(risk, "deny");
  // The compiler preserves repeated references; count occurrences per block, not positions in the list.
  const occurrences = new Map<string, number>();
  const promptComponents = effective.promptComponents.map((part) => {
    if (part.kind !== "block") {
      return {
        key: part.kind,
        label: t(`promptPart.${part.kind}`),
      };
    }
    const occurrence = (occurrences.get(part.id) ?? 0) + 1;
    occurrences.set(part.id, occurrence);
    return {
      key: `${part.id}:${occurrence}`,
      label: t("block", { name: part.name }),
    };
  });

  return (
    <FormSection id="effective" title={t("title")} description={t("savedOnly")}>
      <Stack gap="xs" style={{ overflowWrap: "anywhere" }}>
        <Text size="sm">{t("model", { name: effective.model })}</Text>
        <Text size="sm">
          {t("steps", { value: maxSteps.value, source: t(maxSteps.source) })}
        </Text>
        <Text size="sm">
          {runTokenBudget.source === "agent"
            ? t("runTokens", {
                value: runTokenBudget.value,
                source: t("agent"),
              })
            : t("noRunBudget")}
        </Text>
        {completionTokenLimit && (
          <Text size="sm">
            {t("completionTokens", {
              value: completionTokenLimit.value,
              source: t(completionTokenLimit.source),
            })}
          </Text>
        )}
        <Text size="sm">
          {t("tools", { names: effective.tools.join(", ") || t("none") })}
        </Text>
        <Text size="sm" fw={500}>
          {t("promptComponents")}
        </Text>
        {promptComponents.length > 0 ? (
          <List size="sm" type="ordered">
            {promptComponents.map(({ key, label }) => (
              <List.Item key={key}>{label}</List.Item>
            ))}
          </List>
        ) : (
          <Text size="sm">{t("none")}</Text>
        )}
        <Text size="sm">
          {t("policies", {
            names:
              [
                ...effective.policies,
                ...(effective.ownRules ? [t("ownRules")] : []),
              ].join(", ") || t("none"),
          })}
        </Text>
        <Text size="sm">
          {t("ceiling", {
            name: ceiling.source === "registry" ? ceiling.name : t("server"),
          })}
        </Text>
        {riskSummary && (
          <>
            <Text size="sm" fw={500}>
              {t("riskSummaryTitle")}
            </Text>
            <Text size="sm">
              {t("riskSummaryRead", {
                count: riskTotal("read"),
                allow: riskCount("read", "allow"),
                ask: riskCount("read", "ask"),
                deny: riskCount("read", "deny"),
              })}
            </Text>
            <Text size="sm">
              {t("riskSummaryWrite", {
                count: riskTotal("write"),
                allow: riskCount("write", "allow"),
                ask: riskCount("write", "ask"),
                deny: riskCount("write", "deny"),
              })}
            </Text>
            <Text size="sm">
              {t("riskSummaryDestructive", {
                count: riskTotal("destructive"),
                allow: riskCount("destructive", "allow"),
                ask: riskCount("destructive", "ask"),
                deny: riskCount("destructive", "deny"),
              })}
            </Text>
          </>
        )}
        <Text size="sm" c="dimmed">
          {t("permissionNote")}
        </Text>
      </Stack>
    </FormSection>
  );
}
