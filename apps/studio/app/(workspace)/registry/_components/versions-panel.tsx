"use client";

import { Button, Group, NativeSelect, Stack, Text } from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import {
  defaultVersionPair,
  diffValueText,
  fetchRegistryDiff,
  fetchRegistryVersions,
  formatHistoryDate,
} from "../_lib/history";
import { fetchItemLabels, labelNames, type ItemLabels } from "../_lib/promote";
import { PromoteDialog } from "./promote-dialog";

function DiffValue({ value }: { value: unknown }) {
  const t = useTranslations("Registry.versions.diff");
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
  itemID,
  versions,
}: {
  itemID: string;
  versions: Registry.VersionSummary[];
}) {
  const t = useTranslations("Registry.versions");
  const tDiff = useTranslations("Registry.versions.diff");
  const [from, setFrom] = useState<number>();
  const [to, setTo] = useState<number>();
  const pair = defaultVersionPair(versions);
  const selectedFrom = from ?? pair?.from;
  const selectedTo = to ?? pair?.to;
  const loadDiff = useCallback(() => {
    if (selectedFrom === undefined || selectedTo === undefined) {
      return Promise.resolve(undefined);
    }
    return fetchRegistryDiff(itemID, selectedFrom, selectedTo);
  }, [itemID, selectedFrom, selectedTo]);
  const diff = useResource(
    `registry:${itemID}:diff:${selectedFrom ?? "none"}:${selectedTo ?? "none"}`,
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

  const fileColumns: DataTableColumn<Registry.FileChange>[] = [
    {
      key: "name",
      header: tDiff("fileName"),
      render: (change) => (
        <Text size="xs" ff="monospace">
          {change.name}
        </Text>
      ),
    },
    {
      key: "before",
      header: tDiff("before", { version: selectedFrom ?? "" }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.before ?? tDiff("missing")}
        </Text>
      ),
    },
    {
      key: "after",
      header: tDiff("after", { version: selectedTo ?? "" }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.after ?? tDiff("missing")}
        </Text>
      ),
    },
  ];

  const files = diff.data?.files ?? [];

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
      {files.length > 0 && (
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {tDiff("filesTitle")}
          </Text>
          <DataTable
            caption={tDiff("filesCaption")}
            columns={fileColumns}
            rows={files}
            getRowKey={(row) => row.name}
            minWidth={480}
          />
        </Stack>
      )}
    </FormSection>
  );
}

function LabelsSection({
  itemID,
  versions,
  usageAgents,
  readOnly,
}: {
  itemID: string;
  versions: Registry.VersionSummary[];
  usageAgents: { id: string; name: string }[];
  readOnly: boolean;
}) {
  const t = useTranslations("Registry.labels");
  const tVersions = useTranslations("Registry.versions");
  const loadLabels = useCallback(() => fetchItemLabels(itemID), [itemID]);
  const labels = useResource(`registry:${itemID}:labels`, loadLabels);
  const [promoteLabel, setPromoteLabel] = useState<string>();

  const rows = labelNames(labels.data ?? {}).map((name) => ({
    label: name,
    version: labels.data?.[name],
  }));

  const columns: DataTableColumn<{ label: string; version?: number }>[] = [
    {
      key: "label",
      header: t("columns.label"),
      render: (row) => (
        <Text size="sm" fw={500}>
          {row.label}
        </Text>
      ),
    },
    {
      key: "version",
      header: t("columns.version"),
      render: (row) =>
        row.version === undefined ? (
          <Text size="sm" c="dimmed">
            {t("unset")}
          </Text>
        ) : (
          <Text size="sm">
            {tVersions("versionLabel", { version: row.version })}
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
          variant="default"
          disabled={readOnly || versions.length === 0}
          onClick={() => setPromoteLabel(row.label)}
        >
          {t("promote")}
        </Button>
      ),
    },
  ];

  return (
    <>
      <FormSection
        id="versions-labels"
        title={t("title")}
        description={t("description")}
      >
        <DataTable
          caption={t("caption")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.label}
          loading={labels.data === undefined && labels.error === undefined}
          error={
            labels.error === undefined ? undefined : errorMessage(labels.error)
          }
          onRetry={labels.reload}
          minWidth={480}
          empty={
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          }
        />
      </FormSection>
      {promoteLabel !== undefined && (
        <PromoteDialog
          opened
          onClose={() => setPromoteLabel(undefined)}
          itemID={itemID}
          label={promoteLabel}
          currentVersion={labels.data?.[promoteLabel]}
          versions={versions}
          usageAgents={usageAgents}
          readOnly={readOnly}
          onPromoted={(next: ItemLabels) => {
            labels.reload();
            void next;
          }}
        />
      )}
    </>
  );
}

/** Published history, labels, promote and side-by-side diff for one versioned registry item. */
export function RegistryVersionsPanel({
  itemID,
  usageAgents = [],
  readOnly = false,
}: {
  itemID: string;
  usageAgents?: { id: string; name: string }[];
  readOnly?: boolean;
}) {
  const t = useTranslations("Registry.versions");
  const locale = useLocale();
  const loadVersions = useCallback(
    () => fetchRegistryVersions(itemID),
    [itemID],
  );
  const versions = useResource(`registry:${itemID}:versions`, loadVersions);
  const rows = versions.data ?? [];

  const columns: DataTableColumn<Registry.VersionSummary>[] = [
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
  ];

  return (
    <Stack gap="xl">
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
        <LabelsSection
          itemID={itemID}
          versions={rows}
          usageAgents={usageAgents}
          readOnly={readOnly}
        />
      )}
      {rows.length > 0 && <VersionComparison itemID={itemID} versions={rows} />}
    </Stack>
  );
}
