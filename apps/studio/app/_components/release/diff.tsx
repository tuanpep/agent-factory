"use client";

import { Group, NativeSelect, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

export type DiffRow = { path: string; before?: unknown; after?: unknown };

export type Diff = {
  rows: DiffRow[];
  /** Files that changed, for types that hold files. */
  files?: DiffRow[];
};

function Value({ value }: { value: unknown }) {
  const t = useTranslations("Release.diff");
  return value === undefined ? (
    <Text size="xs" c="dimmed">
      {t("missing")}
    </Text>
  ) : (
    <Text
      component="pre"
      size="xs"
      ff="monospace"
      style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}
    >
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </Text>
  );
}

/** Changed fields, before and after. */
export function DiffTable({
  rows,
  before,
  after,
  caption,
  pathHeader,
}: {
  rows: DiffRow[];
  before: string;
  after: string;
  caption: string;
  pathHeader?: string;
}) {
  const t = useTranslations("Release.diff");
  const columns: DataTableColumn<DiffRow>[] = [
    {
      key: "path",
      header: pathHeader ?? t("path"),
      render: (row) => (
        <Text size="xs" ff="monospace">
          {row.path}
        </Text>
      ),
    },
    {
      key: "before",
      header: before,
      render: (row) => <Value value={row.before} />,
    },
    {
      key: "after",
      header: after,
      render: (row) => <Value value={row.after} />,
    },
  ];
  return (
    <DataTable
      caption={caption}
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.path}
      minWidth={300}
      empty={
        <Text size="sm" c="dimmed">
          {t("noChanges")}
        </Text>
      }
    />
  );
}

/** A diff that is loaded when shown. */
export function LoadedDiff({
  cacheKey,
  load,
  before,
  after,
}: {
  cacheKey: string;
  load: () => Promise<Diff | undefined>;
  before: string;
  after: string;
}) {
  const t = useTranslations("Release.diff");
  const diff = useResource(cacheKey, load);
  if (diff.error !== undefined || diff.data === undefined) {
    return (
      <DataTable
        caption={t("caption")}
        columns={[]}
        rows={[]}
        getRowKey={() => ""}
        loading={diff.error === undefined}
        error={diff.error === undefined ? undefined : errorMessage(diff.error)}
        onRetry={diff.reload}
      />
    );
  }
  const files = diff.data.files ?? [];
  return (
    <Stack gap="sm">
      <DiffTable
        rows={diff.data.rows}
        before={before}
        after={after}
        caption={t("caption")}
      />
      {files.length > 0 && (
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {t("filesTitle")}
          </Text>
          <DiffTable
            rows={files}
            before={before}
            after={after}
            caption={t("filesCaption")}
            pathHeader={t("fileName")}
          />
        </Stack>
      )}
    </Stack>
  );
}

/** Compares any two versions. It opens on the newest one against the one before. */
export function ReleaseDiff({
  cacheKey,
  versions,
  load,
}: {
  cacheKey: string;
  /** Oldest first. */
  versions: number[];
  load: (from: number, to: number) => Promise<Diff>;
}) {
  const t = useTranslations("Release");
  const [from, setFrom] = useState<number>();
  const [to, setTo] = useState<number>();
  const selectedTo = to ?? versions.at(-1);
  // Never the same version on both sides unless the reader picks it.
  const at = versions.indexOf(selectedTo!);
  const selectedFrom = from ?? versions[at - 1] ?? versions[at + 1];
  const bound = useCallback(
    () =>
      selectedFrom === undefined || selectedTo === undefined
        ? Promise.resolve(undefined)
        : load(selectedFrom, selectedTo),
    [load, selectedFrom, selectedTo],
  );
  const options = versions.map((version) => ({
    value: String(version),
    label: t("versionLabel", { version }),
  }));
  if (versions.length < 2) return null;
  return (
    <FormSection
      id="versions-diff"
      title={t("diff.title")}
      description={t("diff.description")}
    >
      <Group grow align="flex-end">
        <NativeSelect
          label={t("diff.from")}
          data={options}
          value={String(selectedFrom)}
          onChange={(event) => setFrom(Number(event.currentTarget.value))}
        />
        <NativeSelect
          label={t("diff.to")}
          data={options}
          value={String(selectedTo)}
          onChange={(event) => setTo(Number(event.currentTarget.value))}
        />
      </Group>
      <LoadedDiff
        key={`${selectedFrom}:${selectedTo}`}
        cacheKey={`${cacheKey}:${selectedFrom}:${selectedTo}`}
        load={bound}
        before={t("diff.version", { version: selectedFrom! })}
        after={t("diff.version", { version: selectedTo! })}
      />
    </FormSection>
  );
}
