"use client";

import { Alert, Button, Group, NativeSelect, Stack, Text } from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Registry } from "@xone/contracts/registry";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest } from "../_lib/manifest";
import {
  defaultVersionPair,
  diffValueText,
  fetchAgentDiff,
  fetchAgentVersions,
  formatHistoryDate,
} from "../_lib/history";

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

/** Published history, changelog and side-by-side diff for one agent. */
export function AgentVersionsPanel({
  agentID,
  name,
}: {
  agentID: string;
  name?: string;
}) {
  const t = useTranslations("Agents.versions");
  const tManifest = useTranslations("Agents.manifest");
  const locale = useLocale();
  const loadVersions = useCallback(
    () => fetchAgentVersions(agentID),
    [agentID],
  );
  const versions = useResource(`agent:${agentID}:versions`, loadVersions);
  const [exportingVersion, setExportingVersion] = useState<number>();
  const [exportError, setExportError] = useState<string>();
  const rows = versions.data ?? [];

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
