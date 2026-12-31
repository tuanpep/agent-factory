"use client";

import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconFileDownload, IconSearch } from "@tabler/icons-react";
import type { Audit } from "@xone/contracts/audit";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AreaTabs } from "@/app/_components/area-tabs";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import type { Issues } from "@/app/_lib/issues";
import { withQuery } from "@/app/_lib/list-search";
import { useAction } from "@/app/_lib/use-request";
import {
  AUTH_FILTER_KEYS,
  AUTH_TYPES,
  authExportFilename,
  authFilterQueryString,
  authFiltersFromParams,
  authRowKey,
  emptyAuthFilters,
  validateAuthFilters,
  type AuthFilterDraft,
  type AuthFilterKey,
} from "../_lib/auth-filters";

/** Write the auth audit export as a JSON attachment and release its object URL. */
export function downloadAuthExport(data: Audit.AuthExport): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = authExportFilename(data.generatedAt);
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function AuthAuditPage() {
  const t = useTranslations("Audit.auth");
  const tShell = useTranslations("Shell");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [draft, setDraft] = useState<AuthFilterDraft>(
    () =>
      authFiltersFromParams(new URLSearchParams(searchParams.toString()))
        .filters,
  );
  const [issues, setIssues] = useState<Issues>({});
  const [failedSubmit, setFailedSubmit] = useState(0);
  const [exported, setExported] = useState<Audit.AuthExport>();
  const { pending, error, runDetailed } = useAction();
  const written = useRef<string | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    const parsed = authFiltersFromParams(params);
    const canonical = authFilterQueryString(parsed.filters);
    if (written.current === undefined) {
      written.current = canonical;
      if (params.toString() !== canonical) {
        router.replace(withQuery("/admin/audit/auth", canonical));
      }
      return;
    }
    if (canonical !== written.current) {
      written.current = canonical;
      setDraft(parsed.filters);
      setIssues({});
    }
  }, [searchParams, router]);

  useEffect(() => {
    if (failedSubmit === 0) return;
    focusFirstInvalid(issues);
  }, [failedSubmit, issues]);

  function replaceUrl(next: AuthFilterDraft) {
    const nextQuery = authFilterQueryString(next);
    if (nextQuery === written.current) return;
    written.current = nextQuery;
    router.replace(withQuery("/admin/audit/auth", nextQuery));
  }

  function updateDraft(next: AuthFilterDraft) {
    setDraft(next);
    if (Object.keys(issues).length > 0) {
      setIssues(validateAuthFilters(next).issues);
    }
    replaceUrl(next);
  }

  function change(key: AuthFilterKey, value: string) {
    updateDraft({ ...draft, [key]: value });
  }

  function clear() {
    updateDraft(emptyAuthFilters());
    setIssues({});
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = validateAuthFilters(draft);
    setIssues(parsed.issues);
    if (Object.keys(parsed.issues).length > 0) {
      setFailedSubmit((count) => count + 1);
      return;
    }
    replaceUrl(parsed.filters);
    setExported(undefined);
    const result = await runDetailed(() => client.audit.auth(parsed.query));
    if ("failure" in result) return;
    setExported(result.value);
  }

  const typeOptions = AUTH_TYPES.map((value) => ({
    value,
    label: t(`types.${value}`),
  }));

  const columns: DataTableColumn<Audit.AuthRecord>[] = [
    {
      key: "time",
      header: t("columns.time"),
      render: (record) => (
        <time dateTime={record.time}>
          <Text size="xs">{record.time}</Text>
        </time>
      ),
    },
    {
      key: "type",
      header: t("columns.type"),
      render: (record) => <Text size="sm">{t(`types.${record.type}`)}</Text>,
    },
    {
      key: "actor",
      header: t("columns.actor"),
      render: (record) => <Text size="xs">{record.actor ?? t("none")}</Text>,
    },
    {
      key: "subject",
      header: t("columns.subject"),
      render: (record) => <Text size="xs">{record.subject ?? t("none")}</Text>,
    },
    {
      key: "ip",
      header: t("columns.ip"),
      render: (record) => <Text size="xs">{record.ip ?? t("none")}</Text>,
    },
    {
      key: "userAgent",
      header: t("columns.userAgent"),
      render: (record) => (
        <Text size="xs" style={{ wordBreak: "break-word" }}>
          {record.userAgent ?? t("none")}
        </Text>
      ),
    },
    {
      key: "outcome",
      header: t("columns.outcome"),
      render: (record) => (
        <Badge
          variant="light"
          color={record.outcome === "ok" ? "green" : "red"}
          size="sm"
        >
          {t(`outcome.${record.outcome}`)}
        </Badge>
      ),
    },
    {
      key: "reason",
      header: t("columns.reason"),
      render: (record) => (
        <Text size="xs" style={{ wordBreak: "break-word" }}>
          {record.reason ?? t("none")}
        </Text>
      ),
    },
  ];

  const hasFilters = AUTH_FILTER_KEYS.some((key) => draft[key].trim() !== "");

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={tShell("areas.audit")} />
        <AreaTabs area="audit" active="/admin/audit/auth" />
        <form noValidate onSubmit={(event) => void generate(event)}>
          <FormSection title={t("filters.title")} description={t("hint")}>
            <FieldIssueSummary issues={issues} id="auth-audit-issues" />
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
              <Box id={fieldAnchorId("user")}>
                <TextInput
                  label={t("filters.user")}
                  placeholder={t("filters.userPlaceholder")}
                  value={draft.user}
                  error={issues.user}
                  onChange={(event) =>
                    change("user", event.currentTarget.value)
                  }
                />
              </Box>
              <Box id={fieldAnchorId("type")}>
                <Select
                  label={t("filters.type")}
                  placeholder={t("filters.allTypes")}
                  data={typeOptions}
                  value={draft.type || null}
                  error={issues.type}
                  clearable
                  onChange={(value) => change("type", value ?? "")}
                />
              </Box>
              <Box id={fieldAnchorId("from")}>
                <TextInput
                  label={t("filters.from")}
                  placeholder={t("filters.fromPlaceholder")}
                  value={draft.from}
                  error={issues.from}
                  onChange={(event) =>
                    change("from", event.currentTarget.value)
                  }
                />
              </Box>
              <Box id={fieldAnchorId("to")}>
                <TextInput
                  label={t("filters.to")}
                  placeholder={t("filters.toPlaceholder")}
                  value={draft.to}
                  error={issues.to}
                  onChange={(event) => change("to", event.currentTarget.value)}
                />
              </Box>
              <Box id={fieldAnchorId("limit")}>
                <TextInput
                  label={t("filters.limit")}
                  placeholder={t("filters.limitPlaceholder")}
                  inputMode="numeric"
                  value={draft.limit}
                  error={issues.limit}
                  onChange={(event) =>
                    change("limit", event.currentTarget.value)
                  }
                />
              </Box>
            </SimpleGrid>
            <Group gap="sm" align="center">
              <Button
                type="submit"
                leftSection={<IconSearch size={16} aria-hidden />}
                loading={pending}
                disabled={pending}
              >
                {pending ? t("generating") : t("generate")}
              </Button>
              {hasFilters && (
                <Button type="button" variant="default" onClick={clear}>
                  {tCommon("clearFilters")}
                </Button>
              )}
            </Group>
          </FormSection>
        </form>
        {error && (
          <Alert color="red" title={t("failed")} role="alert">
            {error}
          </Alert>
        )}
        {exported && (
          <Stack gap="lg">
            <Alert
              color={exported.truncated ? "yellow" : "green"}
              title={t("summary.title")}
              role="status"
            >
              <Stack gap="xs">
                <Text size="sm">
                  {t("summary.items", { count: exported.items.length })}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("summary.generated", { value: exported.generatedAt })}
                </Text>
                {exported.truncated && (
                  <Text size="sm" fw={500}>
                    {t("truncated")}
                  </Text>
                )}
                <Button
                  variant="default"
                  size="xs"
                  w="fit-content"
                  leftSection={<IconFileDownload size={16} aria-hidden />}
                  onClick={() => downloadAuthExport(exported)}
                >
                  {t("download")}
                </Button>
              </Stack>
            </Alert>
            {exported.items.length === 0 ? (
              <EmptyState
                title={t("empty.title")}
                description={t("empty.description")}
              />
            ) : (
              <DataTable
                caption={t("table.caption")}
                columns={columns}
                rows={exported.items}
                getRowKey={authRowKey}
                minWidth={1000}
              />
            )}
          </Stack>
        )}
      </Stack>
    </PageContainer>
  );
}
