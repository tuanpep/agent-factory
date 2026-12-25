"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  List,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import type { Agent } from "@xone/contracts/agent";
import { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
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
import { ChangeRequests } from "@/app/_components/release/changes";
import {
  maintainedChanges,
  type MaintainedChangesApi,
} from "@/app/_components/release/maintained-changes";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { MaintainersPanel } from "@/app/_components/maintainers-panel";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
  useFieldLabels,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import type { SaveState } from "@/app/_components/save-status";
import { StatusBadge } from "@/app/_components/status-badge";
import { useDirtyGuard } from "@/app/_components/dirty-guard";
import {
  WorkbenchFrame,
  type WorkbenchAction,
  type WorkbenchTabs,
} from "@/app/_components/workbench-frame";
import { client } from "@/app/_lib/client";
import {
  conflictOf,
  errorMessage,
  isConflict,
  mapError,
} from "@/app/_lib/errors";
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
  promoteAgent,
  promoteInput,
  publishAgent,
  publishInput,
  saveAgentDraft,
  type AgentEditorTab,
} from "../_lib/history";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest } from "../_lib/manifest";
import {
  BUILD_SECTIONS,
  issueCounts,
  issueSection,
  releaseState,
  sectionCounts,
  type BuildSection,
} from "../_lib/workbench";
import { AgentRuns } from "./agent-runs";
import { AgentReleasePanel } from "./release-panel";
import { BuildNav, BuildSection as Section } from "./build-section";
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
import { AgentRelease } from "./agent-release";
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
  const changeApi = useMemo<MaintainedChangesApi>(
    () => ({
      list: () => client.agent.changes(id ?? ""),
      open: (input) => client.agent.openChange(id ?? "", input),
      update: (changeID, input) =>
        client.agent.updateChange(id ?? "", changeID, input as never),
      submit: (changeID, input) =>
        client.agent.submitChange(id ?? "", changeID, input),
      approve: (changeID, input) =>
        client.agent.approveChange(id ?? "", changeID, input),
      reject: (changeID, input) =>
        client.agent.rejectChange(id ?? "", changeID, input),
      rebase: (changeID, input) =>
        client.agent.rebaseChange(id ?? "", changeID, input),
    }),
    [id],
  );
  const versioned = detail !== undefined;
  const admin = user.role === "admin";
  const wide = useMediaQuery("(min-width: 75em)") ?? false;
  const requested = parseAgentEditorTab(searchParams.get("tab"), versioned);
  // Triggers and shared memory are admin-only on the server. Beside the form, "What will run" needs no section.
  const tab: AgentEditorTab =
    (!admin && (requested === "memory" || requested === "triggers")) ||
    (wide && requested === "effective")
      ? "editor"
      : requested;
  const [asideMode, setAsideMode] = useState<"test" | "effective">(
    requested === "effective" ? "effective" : "test",
  );
  const [openSections, setOpenSections] = useState<readonly BuildSection[]>(
    requested === "memory" && !admin ? ["memory"] : [],
  );
  const [publishOpen, setPublishOpen] = useState(false);
  const [makeLiveOpen, setMakeLiveOpen] = useState(false);
  const [releaseError, setReleaseError] = useState<string>();
  const [publishNote, setPublishNote] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const releaseAction = useAction();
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
  const guard = useDirtyGuard(draft, baseline, { disabled: readOnly });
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
  const loadPolicy = useCallback(
    async () =>
      id && versioned ? client.agent.releasePolicy(id) : Promise.resolve(null),
    [id, versioned],
  );
  const policy = useResource(`agent:${id ?? "new"}:release-policy`, loadPolicy);
  const loadSettings = useCallback(async () => client.settings.get(), []);
  const settings = useResource("settings.info", loadSettings);

  // The field may sit on another tab or in a closed section, so try again once those have rendered.
  useEffect(() => {
    if (!focusRequest.current) return;
    if (focusFirstInvalid(issues)) focusRequest.current = false;
  }, [issues, tab, openSections]);

  const update = (patch: Partial<AgentDraft>) => {
    setDraft((last) => ({ ...last, ...patch }));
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

  function openSection(section: BuildSection) {
    setOpenSections((last) =>
      last.includes(section) ? last : [...last, section],
    );
  }

  /** Brings up the tab and section that hold a field. */
  function reveal(path: string) {
    const section = issueSection(path);
    if (section === "settings") {
      if (versioned && tab !== "maintainers") changeTab("maintainers");
      return;
    }
    if (versioned && tab !== "editor" && tab !== "memory") changeTab("editor");
    openSection(section);
  }

  function showIssues(found: Issues) {
    focusRequest.current = true;
    setIssues(found);
    for (const path of Object.keys(found)) {
      const section = issueSection(path);
      if (section !== "settings") openSection(section);
    }
    const [first] = Object.keys(found);
    if (first) reveal(first);
  }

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
    openSection("io");
    return t("outputs.testBlocked", {
      field: fieldLabel(first[0], labels),
      message: first[1],
    });
  }

  async function submit() {
    if (readOnly || pending || conflict) return;
    const found = toInput(draft, ruleMessages, "", outputMessages);
    if ("issues" in found) {
      showIssues(found.issues);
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
        if (Object.keys(mapped.issues).length > 0) showIssues(mapped.issues);
        return;
      }
      const savedDraft = result.value;
      const next = toDraft(savedDraft.spec);
      setDraft(next);
      setBaseline(next);
      applyRelease(savedDraft);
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
      if (Object.keys(mapped.issues).length > 0) showIssues(mapped.issues);
      return;
    }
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

  async function refreshRelease() {
    versions.reload();
    const fresh = await fetchAgentDraft(id!).catch(() => undefined);
    if (fresh) applyRelease(fresh);
    invalidate(`agent:${id}`);
    onReload?.();
  }

  async function publish(): Promise<boolean> {
    if (!id) return false;
    setReleaseError(undefined);
    const found = publishInput(publishNote, release.revision);
    if ("issues" in found) {
      setReleaseError(Object.values(found.issues).join(" "));
      return false;
    }
    const done = await releaseAction.runDetailed(() =>
      publishAgent(id, found.input),
    );
    if ("failure" in done) {
      setReleaseError(errorMessage(done.failure));
      return false;
    }
    setPublishNote("");
    await refreshRelease();
    return true;
  }

  async function makeLive(): Promise<boolean> {
    const version = release.labels?.latest;
    if (!id || version === undefined) return false;
    setReleaseError(undefined);
    const found = promoteInput(
      "production",
      version,
      "",
      release.labels?.production ?? null,
    );
    if ("issues" in found) {
      setReleaseError(Object.values(found.issues).join(" "));
      return false;
    }
    const done = await releaseAction.runDetailed(() =>
      promoteAgent(id, found.label, found.input),
    );
    if ("failure" in done) {
      setReleaseError(errorMessage(done.failure));
      if (isConflict(done.failure)) await refreshRelease();
      return false;
    }
    await refreshRelease();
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

  const fieldsProps = {
    draft,
    onChange: update,
    issues,
    disabled: fieldDisabled,
  };
  const breadcrumbs = (
    <Breadcrumbs>
      <Anchor
        component={Link}
        href="/agents"
        size="sm"
        onNavigate={guard.onNavigate}
      >
        {t("title")}
      </Anchor>
    </Breadcrumbs>
  );
  const saveStatus = readOnly
    ? undefined
    : { state: saveState, error: conflict ? t("conflictTitle") : saveError };
  const notices = (
    <>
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
      <FieldIssueSummary issues={issues} labels={labels} onSelect={reveal} />
    </>
  );
  const reloadDialog = (
    <ConfirmModal
      opened={reloadOpen}
      onClose={() => setReloadOpen(false)}
      onConfirm={applyReload}
      title={t("reloadTitle")}
      confirmLabel={t("reload")}
      color="brand"
    >
      {t("reloadHint")}
    </ConfirmModal>
  );

  // A new agent needs only a name, instructions and a model. The rest waits in the workbench.
  if (!versioned) {
    return (
      <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
        <WorkbenchFrame
          width="form"
          title={t("new")}
          breadcrumbs={breadcrumbs}
          status={t("workbench.newStatus")}
          saveStatus={saveStatus}
          primary={{
            label: t("workbench.create"),
            submit: true,
            loading: pending,
            disabled: pending,
          }}
          notices={notices}
        >
          <Stack gap="lg">
            <TextInput
              id={fieldAnchorId("name")}
              label={t("name")}
              description={t("nameHint")}
              value={draft.name}
              onChange={(event) => update({ name: event.currentTarget.value })}
              error={issues.name}
              required
              disabled={fieldDisabled}
            />
            <Textarea
              id={fieldAnchorId("prompt")}
              label={t("prompt")}
              value={draft.prompt ?? ""}
              onChange={(event) =>
                update({ prompt: event.currentTarget.value })
              }
              error={issues.prompt}
              autosize
              minRows={6}
              disabled={fieldDisabled}
            />
            <ModelSection {...fieldsProps} providers={providers} basic />
          </Stack>
        </WorkbenchFrame>
      </form>
    );
  }

  const latestVersion = versions.data?.at(-1)?.version;
  const nextVersion = (latestVersion ?? 0) + 1;
  const state = releaseState({
    labels: release.labels,
    draftAhead: hasUnpublishedChanges(
      release.hash,
      versions.data,
      release.labels,
    ),
    guarded: Boolean(policy.data?.policy?.labels.includes("production")),
  });
  // Unknown settings read as off: the button then promises less than it may do.
  const publishGoesLive =
    settings.data?.registry.autoPromote !== false &&
    settings.data !== undefined &&
    !state.guarded;
  const blocked = releaseAction.pending || Boolean(conflict);
  const status = [
    state.live === undefined
      ? t("workbench.status.nothingLive")
      : t("workbench.status.live", { published: state.live }),
    ...(state.latest !== undefined && state.latest !== state.live
      ? [t("workbench.status.waiting", { version: state.latest })]
      : []),
    ...(state.draftAhead ? [t("workbench.status.draftChanges")] : []),
    ...(guard.dirty ? [t("workbench.status.unsaved")] : []),
  ].join(" · ");

  function primaryAction(): WorkbenchAction | undefined {
    if (readOnly) return undefined;
    if (guard.dirty || pending || conflict) {
      return {
        label: t("workbench.saveDraft"),
        submit: true,
        loading: pending,
        disabled: pending || Boolean(conflict),
      };
    }
    if (state.action === "publish") {
      return {
        label: publishGoesLive
          ? t("workbench.publishLive")
          : t("workbench.publish", { version: nextVersion }),
        onClick: () => {
          setReleaseError(undefined);
          setPublishOpen(true);
        },
        disabled: blocked || serverErrors.length > 0,
      };
    }
    if (state.action === "makeLive") {
      return {
        label: t("workbench.makeLive", { version: state.latest! }),
        onClick: () => {
          setReleaseError(undefined);
          setMakeLiveOpen(true);
        },
        disabled: blocked,
      };
    }
    if (state.action === "checkRelease" && tab !== "comparison") {
      return {
        label: t("workbench.checkRelease"),
        onClick: () => {
          changeTab("comparison");
          // This button goes away on that tab, so the keyboard moves to the tab it opened.
          setTimeout(() =>
            document
              .querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
              ?.focus(),
          );
        },
      };
    }
    return undefined;
  }

  const counts = issueCounts({
    ...Object.fromEntries(
      serverErrors.map((error) => [
        error.path.map(String).join("."),
        error.message,
      ]),
    ),
    ...issues,
  });
  const summaries = sectionCounts(draft);
  const sectionTitles: Record<BuildSection, string> = {
    instructions: t("workbench.sections.instructions"),
    model: t("sections.model"),
    tools: t("sections.tools"),
    references: t("workbench.sections.references"),
    io: t("workbench.sections.io"),
    memory: t("tabs.memory"),
    permissions: t("sections.permissions"),
  };
  /** Props of one Build section; optional ones pass what they hold and start closed. */
  const sectionProps = (section: BuildSection, summary?: string) => ({
    id: section,
    title: sectionTitles[section],
    summary,
    opened: openSections.includes(section) || Boolean(counts[section]),
    onToggle: () =>
      setOpenSections((last) =>
        last.includes(section)
          ? last.filter((entry) => entry !== section)
          : [...last, section],
      ),
  });
  const build = (
    <div className={classes.build}>
      <BuildNav
        label={t("workspace.sections")}
        links={BUILD_SECTIONS.map((section) => ({
          id: section,
          label: sectionTitles[section],
          count: counts[section],
        }))}
        onSelect={(section) => openSection(section as BuildSection)}
      />
      <Stack gap="lg" miw={0}>
        <Section {...sectionProps("instructions")}>
          <PromptSection
            {...fieldsProps}
            prompts={ofKind("prompt")}
            partItems={partDetails}
          />
        </Section>
        <Section {...sectionProps("model")}>
          <ModelSection {...fieldsProps} providers={providers} />
          <RoutingSection {...fieldsProps} prompts={ofKind("prompt")} />
        </Section>
        <Section
          {...sectionProps(
            "tools",
            t("workbench.summary.tools", { count: summaries.tools }),
          )}
        >
          <ToolsSection {...fieldsProps} toolboxes={toolboxes} />
        </Section>
        <Section
          {...sectionProps(
            "references",
            t("workbench.summary.added", { count: summaries.references }),
          )}
        >
          <ReferencesSection
            {...fieldsProps}
            items={items}
            partItems={partDetails}
            agents={agents}
            selfID={id}
          />
        </Section>
        <Section
          {...sectionProps(
            "io",
            t("workbench.summary.declared", { count: summaries.io }),
          )}
        >
          <InputSection {...fieldsProps} />
          <OutputSection {...fieldsProps} />
        </Section>
        <Section
          {...sectionProps(
            "memory",
            t(
              summaries.memory
                ? "workbench.summary.on"
                : "workbench.summary.off",
            ),
          )}
        >
          <MemorySettingsSection {...fieldsProps} />
        </Section>
        <Section
          {...sectionProps(
            "permissions",
            t("workbench.summary.permissions", {
              count: summaries.permissions,
            }),
          )}
        >
          <PermissionsSection {...fieldsProps} />
        </Section>
      </Stack>
    </div>
  );

  const whatWillRun = (
    <Stack gap="xl">
      {id && (
        <AgentPreviewPanel
          agentID={id}
          revision={release.revision}
          dirty={guard.dirty}
          allowed={!readOnly}
        />
      )}
      <EffectiveConfiguration effective={detail.effective} saved />
      {id && <McpPanel agentID={id} spec={detail.spec} />}
    </Stack>
  );
  const tryIt = (side: boolean) => (
    <AgentTestPanel
      session={testSession}
      side={side}
      blocker={testBlocker}
      onReload={reloadDraft}
    />
  );
  const section = (
    value: AgentEditorTab,
    label: string,
    content: ReactNode,
  ) => ({
    value,
    label,
    content,
  });
  const groups: WorkbenchTabs["groups"] = id
    ? {
        build: [
          {
            ...section("editor", t("workbench.sections.setup"), build),
            count:
              BUILD_SECTIONS.reduce(
                (sum, entry) => sum + (counts[entry] ?? 0),
                0,
              ) || undefined,
          },
          ...(wide
            ? []
            : [section("effective", t("workbench.whatWillRun"), whatWillRun)]),
        ],
        test: [
          section(
            "tests",
            t("workbench.sections.cases"),
            <AgentTestsPanel
              agentID={id}
              // Only an admin may write or run saved cases.
              readOnly={readOnly || !admin}
              draftBlocker={testBlocker}
            />,
          ),
          section("test", t("workbench.tryIt"), tryIt(false)),
          section(
            "comparison",
            t("workbench.sections.comparison"),
            versions.data?.length ? (
              <AgentReleasePanel
                agentID={id}
                versions={versions.data}
                labels={release.labels ?? {}}
                readOnly={readOnly}
                canCompare={admin}
                maintainers={detail.maintainers}
                onMoved={refreshRelease}
              />
            ) : (
              <Text size="sm" c="dimmed">
                {t("workbench.noVersions")}
              </Text>
            ),
          ),
          section(
            "scores",
            t("tabs.scores"),
            <ScoresPanel
              agentID={id}
              spec={detail.spec}
              readOnly={readOnly || !admin}
            />,
          ),
        ],
        release: [
          section(
            "versions",
            t("tabs.versions"),
            <AgentRelease
              agentID={id}
              name={detail.spec.name}
              admin={admin}
              maintainers={detail.maintainers}
              labels={release.labels ?? {}}
              draftAhead={state.draftAhead}
              dirty={guard.dirty}
              readOnly={readOnly}
              onMoved={refreshRelease}
              onPublishAgain={() => {
                setReleaseError(undefined);
                setPublishOpen(true);
              }}
            />,
          ),
          section(
            "changes",
            t("tabs.changes"),
            <ChangeRequests
              adapter={maintainedChanges({
                cacheKey: `agent:${id}:changes`,
                api: changeApi,
                user,
                maintainers: detail.maintainers ?? [],
                baseVersion:
                  release.labels?.latest ?? release.labels?.production ?? 1,
              })}
            />,
          ),
        ],
        operate: [
          section("runs", t("runs.title"), <AgentRuns agentID={id} />),
          ...(admin
            ? [
                section(
                  "triggers",
                  t("tabs.triggers"),
                  <TriggersPanel agentID={id} readOnly={readOnly} />,
                ),
                section(
                  "memory",
                  t("workbench.sections.memories"),
                  <AgentMemoryPanel agentID={id} readOnly={readOnly} />,
                ),
              ]
            : []),
        ],
        settings: [
          {
            ...section(
              "maintainers",
              t("workbench.sections.general"),
              <Stack gap="xl">
                <BasicsSection {...fieldsProps} />
                <MaintainersPanel
                  type="agent"
                  maintainers={
                    detail.maintainers ?? draftRecord?.maintainers ?? []
                  }
                  user={user}
                  onSave={async (maintainers) => {
                    const saved = await client.agent.maintainers(id, {
                      maintainers,
                    });
                    onReload?.();
                    return saved.maintainers ?? [];
                  }}
                />
              </Stack>,
            ),
            count: counts.settings,
          },
        ],
      }
    : {};

  return (
    <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      <WorkbenchFrame
        width="full"
        title={detail.spec.name}
        breadcrumbs={breadcrumbs}
        health={
          serverErrors.length > 0 ? (
            <StatusBadge kind="readiness" value="broken" />
          ) : undefined
        }
        status={status}
        saveStatus={saveStatus}
        primary={primaryAction()}
        menu={{
          export: {
            label: t("manifest.export"),
            onClick: () => void exportManifest(),
            disabled: exportAction.pending || pending,
          },
          ...(readOnly
            ? {}
            : {
                delete: {
                  label: tCommon("delete"),
                  onClick: () => setDeleteOpen(true),
                  disabled: pending,
                },
              }),
        }}
        tabs={{ groups, value: tab, onChange: changeTab }}
        notices={notices}
        aside={
          wide && tab === "editor"
            ? {
                label: t("workbench.side"),
                content: (
                  <Stack gap="md">
                    <SegmentedControl
                      // Choosing a panel is not an action, so the selected one stays neutral.
                      vars={() => ({
                        root: {
                          "--sc-color": "var(--mantine-color-body)",
                          "--sc-label-color": "var(--mantine-color-text)",
                          "--sc-shadow": "var(--mantine-shadow-xs)",
                          "--sc-radius": undefined,
                          "--sc-padding": undefined,
                          "--sc-font-size": undefined,
                          "--sc-transition-duration": undefined,
                          "--sc-transition-timing-function": undefined,
                        },
                      })}
                      aria-label={t("workbench.side")}
                      value={asideMode}
                      onChange={(value) =>
                        setAsideMode(value as "test" | "effective")
                      }
                      data={[
                        { value: "test", label: t("workbench.tryIt") },
                        {
                          value: "effective",
                          label: t("workbench.whatWillRun"),
                        },
                      ]}
                    />
                    {asideMode === "test" ? tryIt(true) : whatWillRun}
                  </Stack>
                ),
              }
            : undefined
        }
      />
      {reloadDialog}
      <ConfirmModal
        opened={publishOpen}
        onClose={() => setPublishOpen(false)}
        onConfirm={publish}
        title={t("workbench.publishTitle", { version: nextVersion })}
        confirmLabel={
          publishGoesLive
            ? t("workbench.publishLive")
            : t("workbench.publish", { version: nextVersion })
        }
        color="brand"
        pending={releaseAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {publishGoesLive
              ? t("workbench.effect.publishLive")
              : state.guarded
                ? t("workbench.effect.publishGuarded")
                : t("workbench.effect.publish")}
          </Text>
          <Textarea
            label={t("changelog.label")}
            value={publishNote}
            onChange={(event) => setPublishNote(event.currentTarget.value)}
            maxLength={500}
            autosize
            minRows={2}
          />
          {releaseError && (
            <Alert color="red" role="alert">
              {releaseError}
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
      <ConfirmModal
        opened={makeLiveOpen}
        onClose={() => setMakeLiveOpen(false)}
        onConfirm={makeLive}
        title={t("workbench.makeLive", { version: state.latest ?? 0 })}
        confirmLabel={t("workbench.makeLive", { version: state.latest ?? 0 })}
        color="brand"
        pending={releaseAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">{t("workbench.effect.makeLive")}</Text>
          {releaseError && (
            <Alert color="red" role="alert">
              {releaseError}
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
      <ConfirmModal
        opened={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={remove}
        title={tCommon("delete")}
        confirmLabel={tCommon("delete")}
        pending={pending}
      >
        <Text size="sm">
          {tCommon("confirmDelete", { name: detail.spec.name })}
        </Text>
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
