"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  List,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import type { Agent } from "@xone/contracts/agent";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";

import { useReadOnlyHint } from "@/app/_components/auth/admin-only";
import { isBuilder } from "@/app/_lib/workspace-scope";
import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { MaintainersPanel } from "@/app/_components/maintainers-panel";
import {
  FieldIssueSummary,
  fieldAnchorId,
  useFieldLabels,
} from "@/app/_components/field-issue-summary";
import { StatusBadge } from "@/app/_components/status-badge";
import {
  WorkbenchFrame,
  type WorkbenchAction,
  type WorkbenchTabs,
} from "@/app/_components/workbench-frame";
import { client } from "@/app/_lib/client";
import { fieldLabel } from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import { agentPathLabels, outputIssues } from "../_lib/agent-form";
import { parseAgentEditorTab, type AgentEditorTab } from "../_lib/history";
import { BUILD_SECTIONS, issueCounts, issueSection } from "../_lib/workbench";
import { A2aPanel } from "./a2a-panel";
import { AgentChanges } from "./agent-changes";
import { AgentMemoryPanel } from "./agent-memory-panel";
import { useAgentMenu } from "./agent-menu";
import { AgentPreviewPanel } from "./agent-preview-panel";
import { AgentRelease } from "./agent-release";
import { AgentRuns } from "./agent-runs";
import { BasicsSection, ModelSection } from "./agent-sections";
import { AgentTestPanel } from "./agent-test-panel";
import { RefinePanel } from "./refine-panel";
import { BuildTab, useBuildSections } from "./build-tab";
import { EffectiveConfiguration } from "./effective-configuration";
import { McpPanel } from "./mcp-panel";
import { ReleaseDialogs, useReleaseFlow } from "./release-flow";
import { AgentReleasePanel } from "./release-panel";
import { ScoresPanel } from "./scores-panel";
import { useSidePanel } from "./side-panel";
import { AgentTestsPanel } from "./tests-panel";
import { TriggersPanel } from "./triggers-panel";
import { useAgentDraft, useOutputMessages } from "./use-agent-draft";
import { useDraftSession } from "./use-draft-session";
import { useFieldIssues } from "./use-field-issues";

export type AgentDetail = AgentSpec.Detail & {
  effective?: Agent.Effective;
};

export type AgentEditorProps = {
  detail?: AgentDetail;
  draftRecord?: AgentSpec.Draft;
  items: Registry.Item[];
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  providers: Provider.Info[];
  readOnly?: boolean;
  onReload?: () => void;
  createFields?: { ownerID?: string; purpose?: string };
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
  createFields,
}: AgentEditorProps) {
  const t = useTranslations("Agents");
  const user = useOptionalAuth()?.user ?? { id: "", role: "admin" as const };
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const id = detail?.spec.id ?? draftRecord?.agentID;
  const versioned = detail !== undefined;
  const admin = user.role === "admin";
  const builder = "email" in user && isBuilder(user);
  const readOnlyHint = useReadOnlyHint(user, t("readOnlyHint"));
  const wide = useMediaQuery("(min-width: 75em)") ?? false;
  const requested = parseAgentEditorTab(searchParams.get("tab"), versioned);
  // Triggers and shared memory are admin-only on the server. Beside the form, "What will run" needs no section.
  const tab: AgentEditorTab =
    (!admin && (requested === "memory" || requested === "triggers")) ||
    (wide && requested === "effective")
      ? "editor"
      : requested;
  const sidePanel = useSidePanel(
    requested === "effective" ? "effective" : "test",
  );
  const sections = useBuildSections(
    requested === "memory" && !admin ? ["memory"] : [],
  );
  const fieldIssues = useFieldIssues(revealAll, tab, sections.opened);
  const { issues } = fieldIssues;
  const form = useAgentDraft({
    id,
    detail,
    draftRecord,
    readOnly,
    onReload,
    onIssues: fieldIssues.show,
    onClearIssues: fieldIssues.clear,
    createFields,
  });
  const { draft, update, release, serverErrors, conflict, pending, guard } =
    form;
  const flow = useReleaseFlow({
    id,
    versioned,
    release,
    applyRelease: form.applyRelease,
    onReload,
  });
  const agentMenu = useAgentMenu({
    agentID: id,
    name: detail?.spec.name,
    readOnly,
    pending,
    onDelete: form.remove,
  });
  const outputMessages = useOutputMessages();
  // Held here so that the side panel and the Test tab show one session, and switching tabs loses nothing.
  const testSession = useDraftSession({
    agentID: versioned ? id : undefined,
    revision: release.revision,
    dirty: guard.dirty,
  });

  function changeTab(next: string) {
    const params = new URLSearchParams(searchString);
    const query = writeParam(params, "tab", next === "editor" ? null : next);
    router.replace(withQuery(pathname, query), { scroll: false });
  }

  /** Brings up the tab and section that hold a field. */
  function reveal(path: string) {
    const section = issueSection(path);
    if (section === "settings") {
      if (versioned && tab !== "maintainers") changeTab("maintainers");
      return;
    }
    if (versioned && tab !== "editor" && tab !== "memory") changeTab("editor");
    sections.open(section);
  }

  /** Opens every section holding one of the fields, and brings up the first. */
  function revealAll(paths: string[]) {
    for (const path of paths) {
      const section = issueSection(path);
      if (section !== "settings") sections.open(section);
    }
    const [first] = paths;
    if (first) reveal(first);
  }

  /** A test runs the saved draft, so refuse while the edited outputs could not be saved. */
  function testBlocker() {
    const found = outputIssues(draft, outputMessages);
    fieldIssues.replace("io.output.", found);
    const [first] = Object.entries(found);
    if (!first) return undefined;
    sections.open("io");
    return t("outputs.testBlocked", {
      field: fieldLabel(first[0], labels),
      message: first[1],
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void form.submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!conflict) void form.submit();
    }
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
    completion: t("completion.title"),
    "completion.evidence": t("completion.evidence"),
    "completion.judge": t("completion.judge.enabled"),
    "completion.judge.rubric": t("completion.judge.rubric"),
    "completion.judge.rubric.version": t("completion.judge.version"),
    "completion.judge.threshold": t("completion.judge.threshold"),
    "completion.judge.maxCost": t("completion.judge.maxCost"),
    "completion.judge.model": t("completion.judge.model"),
    "completion.judge.provider": t("completion.judge.provider"),
  };
  const fieldsProps = {
    draft,
    onChange: update,
    issues,
    disabled: readOnly || pending,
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
    : {
        state: form.saveState,
        error: conflict ? t("conflictTitle") : form.saveError,
      };
  const notices = (
    <>
      {readOnly && (
        <Alert color="blue" title={t("readOnlyTitle")}>
          {readOnlyHint}
        </Alert>
      )}
      {agentMenu.notice}
      {conflict && (
        <Alert color="red" title={t("conflictTitle")} role="alert">
          <Stack gap="sm">
            <Text size="sm">{t("conflictHint")}</Text>
            <Button
              type="button"
              variant="default"
              size="xs"
              w="fit-content"
              onClick={form.reload.ask}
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
      opened={form.reload.opened}
      onClose={form.reload.close}
      onConfirm={form.reload.apply}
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
          status={
            builder ? t("workbench.newStatusBuilder") : t("workbench.newStatus")
          }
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
              disabled={fieldsProps.disabled}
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
              disabled={fieldsProps.disabled}
            />
            <ModelSection {...fieldsProps} providers={providers} basic />
          </Stack>
        </WorkbenchFrame>
      </form>
    );
  }

  const { state } = flow;
  const blocked = flow.pending || Boolean(conflict);
  const status = [
    state.live === undefined
      ? t("workbench.status.nothingLive")
      : t("workbench.status.live", { published: state.live }),
    ...(state.latest !== undefined && state.latest !== state.live
      ? [
          flow.awaitingApproval
            ? t("workbench.status.awaiting", { version: state.latest })
            : t("workbench.status.waiting", { version: state.latest }),
        ]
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
        label: flow.submits
          ? t("workbench.submit", { version: flow.nextVersion })
          : flow.publishGoesLive
            ? t("workbench.publishLive")
            : t("workbench.publish", { version: flow.nextVersion }),
        onClick: flow.openPublish,
        disabled: blocked || serverErrors.length > 0,
      };
    }
    if (state.action === "makeLive" && !flow.awaitingApproval) {
      return {
        label: t("workbench.makeLive", { version: state.latest! }),
        onClick: flow.openMakeLive,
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
      {id && <McpPanel agentID={id} spec={detail.spec} admin={admin} />}
      {id && <A2aPanel agentID={id} live={state.live} admin={admin} />}
    </Stack>
  );
  const tryIt = (side: boolean) => (
    <AgentTestPanel
      session={testSession}
      side={side}
      blocker={testBlocker}
      onReload={form.reload.request}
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
  const build = (
    <Stack gap="md">
      {!readOnly && (admin || builder) && (
        <RefinePanel
          draft={draft}
          provider={draft.provider ?? providers[0]?.id}
          toolboxes={toolboxes}
          disabled={pending}
          onApply={update}
        />
      )}
      <BuildTab
        sections={sections}
        counts={counts}
        fields={fieldsProps}
        items={items}
        agents={agents}
        toolboxes={toolboxes}
        providers={providers}
        selfID={id}
      />
    </Stack>
  );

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
              // Admins and the workspace's builders write and run saved cases.
              readOnly={readOnly || !(admin || builder)}
              draftBlocker={testBlocker}
            />,
          ),
          section("test", t("workbench.tryIt"), tryIt(false)),
          section(
            "comparison",
            t("workbench.sections.comparison"),
            flow.versions?.length ? (
              <AgentReleasePanel
                agentID={id}
                versions={flow.versions}
                labels={release.labels ?? {}}
                readOnly={readOnly}
                canCompare={admin}
                maintainers={detail.maintainers}
                onMoved={flow.refresh}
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
              onMoved={flow.refresh}
              onPublishAgain={flow.openPublish}
            />,
          ),
          section(
            "changes",
            t("tabs.changes"),
            <AgentChanges
              agentID={id}
              user={user}
              maintainers={detail.maintainers ?? []}
              baseVersion={
                release.labels?.latest ?? release.labels?.production ?? 1
              }
            />,
          ),
        ],
        operate: [
          section(
            "runs",
            t("runs.title"),
            <AgentRuns
              agentID={id}
              scorers={detail.spec.scoring?.scorers}
              canScore={!readOnly}
            />,
          ),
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
        menu={agentMenu.menu}
        tabs={{ groups, value: tab, onChange: changeTab }}
        notices={notices}
        aside={
          wide && tab === "editor"
            ? sidePanel({
                test: () => tryIt(true),
                effective: () => whatWillRun,
              })
            : undefined
        }
      />
      {reloadDialog}
      <ReleaseDialogs flow={flow} />
      {agentMenu.dialog}
    </form>
  );
}
