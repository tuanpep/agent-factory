"use client";

import {
  Alert,
  Button,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { AuditStream } from "@xone/contracts/audit-stream";
import { PageHeader } from "@xone/ui/components/page-header";
import { IconFileDownload, IconSearch } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { AreaTabs } from "@/app/_components/area-tabs";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { FormSection } from "@/app/_components/form-section";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { useAction } from "@/app/_lib/use-request";

const FIELDS = [
  "actor",
  "account",
  "target",
  "action",
  "runID",
  "from",
  "to",
] as const;

export function AuditStreamPage() {
  const t = useTranslations("AuditStream");
  const tShell = useTranslations("Shell");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [found, setFound] = useState<{
    query: AuditStream.Query;
    page: AuditStream.Page;
  }>();
  const [invalid, setInvalid] = useState(false);
  const { pending, error, runDetailed } = useAction();

  async function read(
    query: AuditStream.Query,
    shown: AuditStream.Record[] = [],
    before?: string,
  ) {
    const result = await runDetailed(() =>
      client.audit.stream({ ...query, ...(before ? { before } : {}) }),
    );
    if ("failure" in result) return;
    setFound({
      query,
      page: { ...result.value, items: [...shown, ...result.value.items] },
    });
  }

  function search(event: FormEvent) {
    event.preventDefault();
    const parsed = AuditStream.Query.safeParse(
      Object.fromEntries(
        Object.entries(draft).flatMap(([key, value]) =>
          value.trim() ? [[key, value.trim()]] : [],
        ),
      ),
    );
    setInvalid(!parsed.success);
    if (parsed.success) void read(parsed.data);
  }

  const set = (key: string, value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const columns: DataTableColumn<AuditStream.Record>[] = [
    {
      key: "time",
      header: t("columns.time"),
      render: (record) => <Text size="xs">{record.time}</Text>,
    },
    {
      key: "category",
      header: t("columns.category"),
      render: (record) => (
        <Stack gap={0}>
          <Text size="sm">{t(`categories.${record.category}`)}</Text>
          <Text size="xs" c="dimmed">
            {record.action}
          </Text>
        </Stack>
      ),
    },
    {
      key: "actor",
      header: t("columns.actor"),
      render: (record) => (
        <Stack gap={0}>
          <Text size="xs">{record.actor ?? t("none")}</Text>
          {record.account !== null && record.account !== record.actor && (
            <Text size="xs" c="dimmed">
              {t("as", { name: record.account })}
            </Text>
          )}
        </Stack>
      ),
    },
    {
      key: "target",
      header: t("columns.target"),
      render: (record) => (
        <Text size="xs" style={{ wordBreak: "break-word" }}>
          {record.target}
        </Text>
      ),
    },
    {
      key: "result",
      header: t("columns.result"),
      render: (record) => (
        <Text size="sm">{t(`results.${record.result}`)}</Text>
      ),
    },
    {
      key: "run",
      header: t("columns.run"),
      render: (record) =>
        record.runID ? (
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={() => {
              setDraft({ runID: record.runID! });
              void read({ runID: record.runID });
            }}
          >
            {record.runID}
          </Button>
        ) : (
          <Text size="xs">{t("none")}</Text>
        ),
    },
  ];

  const page = found?.page;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={tShell("areas.audit")} />
        <AreaTabs area="audit" active="/admin/audit/stream" />
        <form noValidate onSubmit={search}>
          <FormSection title={t("title")} description={t("hint")}>
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
              <Select
                label={t("filters.category")}
                data={AuditStream.Category.options.map((value) => ({
                  value,
                  label: t(`categories.${value}`),
                }))}
                value={draft.category || null}
                onChange={(value) => set("category", value ?? "")}
                clearable
              />
              <Select
                label={t("filters.result")}
                data={AuditStream.Result.options.map((value) => ({
                  value,
                  label: t(`results.${value}`),
                }))}
                value={draft.result || null}
                onChange={(value) => set("result", value ?? "")}
                clearable
              />
              {FIELDS.map((field) => (
                <TextInput
                  key={field}
                  label={t(`filters.${field}`)}
                  value={draft[field] ?? ""}
                  onChange={(event) => set(field, event.currentTarget.value)}
                />
              ))}
            </SimpleGrid>
            <Group>
              <Button
                type="submit"
                leftSection={<IconSearch size={16} aria-hidden />}
                loading={pending}
              >
                {t("search")}
              </Button>
            </Group>
          </FormSection>
        </form>
        {(invalid || error) && (
          <Alert color="red" role="alert" title={t("failed")}>
            {invalid ? t("invalid") : error}
          </Alert>
        )}
        {page &&
          (page.items.length === 0 ? (
            <EmptyState title={t("empty")} />
          ) : (
            <Stack gap="sm">
              <Group justify="space-between">
                <Text size="sm" role="status">
                  {t("count", { count: page.items.length })}
                </Text>
                <Button
                  variant="default"
                  size="xs"
                  leftSection={<IconFileDownload size={16} aria-hidden />}
                  onClick={() =>
                    downloadBlob(
                      new Blob([JSON.stringify(page, null, 2)], {
                        type: "application/json",
                      }),
                      "audit-records.json",
                    )
                  }
                >
                  {t("download")}
                </Button>
              </Group>
              <DataTable
                caption={t("title")}
                columns={columns}
                rows={page.items}
                getRowKey={(record) => String(record.seq)}
                minWidth={1000}
              />
              {typeof page.next === "string" && (
                <Button
                  variant="default"
                  w="fit-content"
                  loading={pending}
                  onClick={() =>
                    void read(found.query, page.items, page.next as string)
                  }
                >
                  {t("older")}
                </Button>
              )}
            </Stack>
          ))}
      </Stack>
    </PageContainer>
  );
}
