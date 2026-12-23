"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  NativeSelect,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Registry } from "@xone/contracts/registry";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage, isConflict } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest } from "../_lib/manifest";
import {
  defaultVersionPair,
  diffValueText,
  fetchAgentDiff,
  fetchAgentDraft,
  fetchAgentVersions,
  formatHistoryDate,
  promoteAgent,
  promoteInput,
  publishAgent,
  publishInput,
} from "../_lib/history";
import { AgentReleasePanel } from "./release-panel";

function DiffValue({ value }: { value: unknown }) {
  const t = useTranslations("Agents.versions.diff");
  if (value === undefined) {
    return (
      <Text size="xs" c="dimmed">
        {t("missing")}
      </Text>
    );
  }
  return (
    <Text
      component="pre"
      size="xs"
      style={{
        margin: 0,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        fontFamily: "var(--mantine-font-family-monospace)",
      }}
    >
      {diffValueText(value)}
    </Text>
  );
}

function VersionComparison({
  agentID,
  versions,
}: {
  agentID: string;
  versions: AgentSpec.VersionSummary[];
}) {
  const t = useTranslations("Agents.versions");
  const tDiff = useTranslations("Agents.versions.diff");
  const [from, setFrom] = useState<number>();
  const [to, setTo] = useState<number>();
  const pair = defaultVersionPair(versions);
  const selectedFrom = from ?? pair?.from;
  const selectedTo = to ?? pair?.to;
  const loadDiff = useCallback(() => {
    if (selectedFrom === undefined || selectedTo === undefined) {
      return Promise.resolve(undefined);
    }
    return fetchAgentDiff(agentID, selectedFrom, selectedTo);
  }, [agentID, selectedFrom, selectedTo]);
  const diff = useResource(
    `agent:${agentID}:diff:${selectedFrom ?? "none"}:${selectedTo ?? "none"}`,
    loadDiff,
  );

  const options = versions.map((entry) => ({
    value: String(entry.version),
    label: t("versionLabel", { version: entry.version }),
  }));

  const fieldColumns: DataTableColumn<Registry.FieldChange>[] = [
    {
      key: "path",
      header: tDiff("path"),
      render: (change) => (
        <Text size="xs" ff="monospace">
          {change.path}
        </Text>
      ),
    },
    {
      key: "before",
      header: tDiff("before", { version: selectedFrom ?? "" }),
      render: (change) => <DiffValue value={change.before} />,
    },
    {
      key: "after",
      header: tDiff("after", { version: selectedTo ?? "" }),
      render: (change) => <DiffValue value={change.after} />,
    },
  ];

  return (
    <FormSection
      id="versions-diff"
      title={tDiff("title")}
      description={tDiff("description")}
    >
      <Group grow align="flex-end">
        <NativeSelect
          label={tDiff("from")}
          data={options}
          value={selectedFrom === undefined ? "" : String(selectedFrom)}
          onChange={(event) => setFrom(Number(event.currentTarget.value))}
          disabled={versions.length === 0}
        />
        <NativeSelect
          label={tDiff("to")}
          data={options}
          value={selectedTo === undefined ? "" : String(selectedTo)}
          onChange={(event) => setTo(Number(event.currentTarget.value))}
          disabled={versions.length === 0}
        />
      </Group>
      <DataTable
        caption={tDiff("caption")}
        columns={fieldColumns}
        rows={diff.data?.fields ?? []}
        getRowKey={(row) => row.path}
        loading={diff.data === undefined && diff.error === undefined}
        error={diff.error === undefined ? undefined : errorMessage(diff.error)}
        onRetry={diff.reload}
        minWidth={640}
        empty={
          <Text size="sm" c="dimmed">
            {tDiff("noChanges")}
          </Text>
        }
      />
    </FormSection>
  );
}

export type AgentVersionsPanelProps = {
  agentID: string;
  name?: string;
  labels?: Record<string, number>;
  revision?: number;
  dirty?: boolean;
  readOnly?: boolean;
  onDraftChange?: (draft: AgentSpec.Draft) => void;
};

/** Publish, labels, published history, changelog and side-by-side diff for one agent. */
export function AgentVersionsPanel({
  agentID,
  name,
  labels,
  revision,
  dirty = false,
  readOnly = false,
  onDraftChange,
}: AgentVersionsPanelProps) {
  const t = useTranslations("Agents.versions");
  const tRoot = useTranslations("Agents");
  const tManifest = useTranslations("Agents.manifest");
  const locale = useLocale();
  const loadVersions = useCallback(
    () => fetchAgentVersions(agentID),
    [agentID],
  );
  const versions = useResource(`agent:${agentID}:versions`, loadVersions);
  const needsDraft = labels === undefined;
  const loadDraft = useCallback(
    () =>
      needsDraft
        ? fetchAgentDraft(agentID)
        : Promise.resolve<AgentSpec.Draft | undefined>(undefined),
    [agentID, needsDraft],
  );
  const draftResource = useResource(
    needsDraft ? `agent:${agentID}:draft` : `agent:${agentID}:draft:skipped`,
    loadDraft,
  );
  const activeLabels = labels ?? draftResource.data?.labels ?? {};
  const activeRevision = revision ?? draftResource.data?.revision;
  const [exportingVersion, setExportingVersion] = useState<number>();
  const [exportError, setExportError] = useState<string>();
  const rows = versions.data ?? [];
  const publishAction = useAction();
  const promoteAction = useAction();
  const [publishNote, setPublishNote] = useState("");
  const [publishError, setPublishError] = useState<string>();
  const [publishNotice, setPublishNotice] = useState<string>();
  const [promoteLabel, setPromoteLabel] = useState("production");
  const [promoteVersion, setPromoteVersion] = useState<string>();
  const [promoteReason, setPromoteReason] = useState("");
  const [promoteError, setPromoteError] = useState<string>();
  const [promoteNotice, setPromoteNotice] = useState<string>();
  const latestVersion = rows.at(-1)?.version;
  const selectedPromoteVersion =
    promoteVersion ??
    (latestVersion === undefined ? "" : String(latestVersion));
  const versionOptions = [...rows].reverse().map((entry) => ({
    value: String(entry.version),
    label: t("versionLabel", { version: entry.version }),
  }));

  async function refreshDraft() {
    versions.reload();
    if (onDraftChange) {
      const fresh = await fetchAgentDraft(agentID).catch(() => undefined);
      if (fresh) onDraftChange(fresh);
      return;
    }
    if (needsDraft) draftResource.reload();
  }

  async function handlePublish() {
    setPublishError(undefined);
    setPublishNotice(undefined);
    const found = publishInput(publishNote, activeRevision);
    if ("issues" in found) {
      setPublishError(Object.values(found.issues).join(" "));
      return;
    }
    const done = await publishAction.runDetailed(() =>
      publishAgent(agentID, found.input),
    );
    if ("failure" in done) {
      setPublishError(errorMessage(done.failure));
      return;
    }
    setPublishNote("");
    setPublishNotice(t("publish.success", { version: done.value.version }));
    await refreshDraft();
  }

  async function handlePromote(label: string, version: number, reason = "") {
    setPromoteError(undefined);
    setPromoteNotice(undefined);
    const current = activeLabels[label];
    const found = promoteInput(
      label,
      version,
      reason,
      current === undefined ? null : current,
    );
    if ("issues" in found) {
      setPromoteError(Object.values(found.issues).join(" "));
      return;
    }
    const done = await promoteAction.runDetailed(() =>
      promoteAgent(agentID, found.label, found.input),
    );
    if ("failure" in done) {
      if (isConflict(done.failure)) await refreshDraft();
      setPromoteError(errorMessage(done.failure));
      return;
    }
    setPromoteReason("");
    setPromoteNotice(
      t("labels.moved", {
        name: done.value.label,
        version: done.value.version,
      }),
    );
    await refreshDraft();
  }

  const labelRows = Object.entries(activeLabels).toSorted(([left], [right]) =>
    left.localeCompare(right),
  );

  async function handleExport(version: number) {
    setExportError(undefined);
    setExportingVersion(version);
    try {
      const exported = await manifestApi.export(
        agentID,
        version,
        `${name ?? agentID}.yaml`,
      );
      downloadManifest(exported.blob, exported.filename);
    } catch (cause) {
      setExportError(errorMessage(cause));
    } finally {
      setExportingVersion(undefined);
    }
  }

  const columns: DataTableColumn<AgentSpec.VersionSummary>[] = [
    {
      key: "version",
      header: t("columns.version"),
      render: (row) => (
        <Text size="sm" fw={500}>
          {t("versionLabel", { version: row.version })}
        </Text>
      ),
    },
    {
      key: "hash",
      header: t("columns.hash"),
      render: (row) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {row.hash}
        </Text>
      ),
    },
    {
      key: "changelog",
      header: t("columns.changelog"),
      render: (row) =>
        row.changelog ? (
          <Text size="sm">{row.changelog}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            {t("noChangelog")}
          </Text>
        ),
    },
    {
      key: "author",
      header: t("columns.author"),
      render: (row) => <Text size="sm">{row.author}</Text>,
    },
    {
      key: "createdAt",
      header: t("columns.createdAt"),
      render: (row) => (
        <Text size="xs" c="dimmed">
          <time dateTime={row.createdAt}>
            {formatHistoryDate(row.createdAt, locale)}
          </time>
        </Text>
      ),
    },
    {
      key: "actions",
      header: t("columns.actions"),
      render: (row) => (
        <Button
          type="button"
          size="xs"
          variant="subtle"
          aria-label={t("exportVersion", { version: row.version })}
          loading={exportingVersion === row.version}
          disabled={
            exportingVersion !== undefined && exportingVersion !== row.version
          }
          onClick={() => void handleExport(row.version)}
        >
          {t("export")}
        </Button>
      ),
    },
  ];

  return (
    <Stack gap="xl">
      {!readOnly && (
        <FormSection
          id="versions-publish"
          title={t("publish.title")}
          description={t("publish.description")}
        >
          <Textarea
            label={tRoot("changelog.label")}
            value={publishNote}
            onChange={(event) => setPublishNote(event.currentTarget.value)}
            maxLength={500}
            autosize
            minRows={2}
            disabled={publishAction.pending}
          />
          {dirty && (
            <Text size="xs" c="dimmed">
              {t("publish.dirty")}
            </Text>
          )}
          <Group gap="sm">
            <Button
              type="button"
              loading={publishAction.pending}
              disabled={publishAction.pending || dirty}
              onClick={() => void handlePublish()}
            >
              {t("publish.button")}
            </Button>
          </Group>
          {publishError && (
            <Alert color="red" role="alert">
              <Text size="sm">{publishError}</Text>
            </Alert>
          )}
          {publishNotice && (
            <Text size="sm" c="green" role="status">
              {publishNotice}
            </Text>
          )}
        </FormSection>
      )}

      <FormSection
        id="versions-labels"
        title={t("labels.title")}
        description={t("labels.description")}
      >
        <Stack gap="sm">
          {labelRows.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("labels.empty")}
            </Text>
          ) : (
            labelRows.map(([label, version]) => {
              const previous = rows
                .filter((entry) => entry.version < version)
                .at(-1)?.version;
              return (
                <Card key={label} withBorder padding="sm" radius="sm">
                  <Group justify="space-between" align="center" wrap="wrap">
                    <Group gap="xs">
                      <Text size="sm" fw={600}>
                        {label}
                      </Text>
                      <Badge variant="light">
                        {t("versionLabel", { version })}
                      </Badge>
                    </Group>
                    {!readOnly && previous !== undefined && (
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        aria-label={t("labels.rollbackLabel", {
                          name: label,
                          version: previous,
                        })}
                        loading={promoteAction.pending}
                        onClick={() =>
                          void handlePromote(
                            label,
                            previous,
                            t("labels.rollbackReason", { version: previous }),
                          )
                        }
                      >
                        {t("labels.rollback")}
                      </Button>
                    )}
                  </Group>
                </Card>
              );
            })
          )}
          {!readOnly && (
            <Stack gap="sm">
              <Text size="sm" fw={600}>
                {t("labels.promoteTitle")}
              </Text>
              <Group grow align="flex-end">
                <TextInput
                  label={t("labels.label")}
                  placeholder={t("labels.labelPlaceholder")}
                  value={promoteLabel}
                  onChange={(event) =>
                    setPromoteLabel(event.currentTarget.value)
                  }
                  disabled={promoteAction.pending}
                />
                <NativeSelect
                  label={t("labels.version")}
                  data={versionOptions}
                  value={selectedPromoteVersion}
                  onChange={(event) =>
                    setPromoteVersion(event.currentTarget.value)
                  }
                  disabled={rows.length === 0 || promoteAction.pending}
                />
              </Group>
              <TextInput
                label={t("labels.reason")}
                value={promoteReason}
                onChange={(event) =>
                  setPromoteReason(event.currentTarget.value)
                }
                maxLength={500}
                disabled={promoteAction.pending}
              />
              <Group gap="sm">
                <Button
                  type="button"
                  loading={promoteAction.pending}
                  disabled={
                    promoteAction.pending ||
                    rows.length === 0 ||
                    selectedPromoteVersion === ""
                  }
                  onClick={() =>
                    void handlePromote(
                      promoteLabel,
                      Number(selectedPromoteVersion),
                    )
                  }
                >
                  {t("labels.promote")}
                </Button>
              </Group>
            </Stack>
          )}
          {promoteError && (
            <Alert color="red" role="alert">
              <Text size="sm">{promoteError}</Text>
            </Alert>
          )}
          {promoteNotice && (
            <Text size="sm" c="green" role="status">
              {promoteNotice}
            </Text>
          )}
        </Stack>
      </FormSection>
      {rows.length > 0 && (
        <AgentReleasePanel
          agentID={agentID}
          versions={rows}
          labels={activeLabels}
          readOnly={readOnly}
          onMoved={refreshDraft}
        />
      )}
            {exportError && (
        <Alert color="red" title={tManifest("exportFailed")} role="alert">
          <Text size="sm">{exportError}</Text>
        </Alert>
      )}
      <FormSection
        id="versions-history"
        title={t("title")}
        description={t("description")}
      >
        <DataTable
          caption={t("caption")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => String(row.version)}
          loading={versions.data === undefined && versions.error === undefined}
          error={
            versions.error === undefined
              ? undefined
              : errorMessage(versions.error)
          }
          onRetry={versions.reload}
          minWidth={720}
          empty={
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          }
        />
      </FormSection>
      {rows.length > 0 && (
        <VersionComparison agentID={agentID} versions={rows} />
      )}
    </Stack>
  );
}
