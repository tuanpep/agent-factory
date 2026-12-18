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
import { errorMessage } from "@/app/_lib/errors";
import { choices, type Issues } from "@/app/_lib/issues";
import { withQuery } from "@/app/_lib/list-search";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  callRowKey,
  emptyFilters,
  exportFilename,
  FILTER_KEYS,
  filterQueryString,
  filtersFromParams,
  formatDefinitionHash,
  formatDuration,
  formatTargets,
  formatToolboxCall,
  validateFilters,
  type FilterDraft,
  type FilterKey,
} from "../_lib/filters";

const loadToolboxes = () => client.toolbox.list();

/** Write the redacted export as a JSON attachment and release its object URL. */
export function downloadExport(data: Audit.Export): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFilename(data.generatedAt);
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

function approvalColor(
  approval: Audit.Call["approval"],
): "green" | "orange" | "red" | "gray" {
  if (approval === "allowed") return "green";
  if (approval === "none") return "gray";
  if (approval === "rejected") return "orange";
  return "red";
}

export function AuditPage() {
  const t = useTranslations("Audit");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [draft, setDraft] = useState<FilterDraft>(
    () =>
      filtersFromParams(new URLSearchParams(searchParams.toString())).filters,
  );
  const [issues, setIssues] = useState<Issues>({});
  const [failedSubmit, setFailedSubmit] = useState(0);
  const [exported, setExported] = useState<Audit.Export>();
  const [lastQuery, setLastQuery] = useState<Audit.Query>();
  const { pending, error, runDetailed } = useAction();
  const toolboxes = useResource("toolbox.list", loadToolboxes);
  const written = useRef<string | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    const parsed = filtersFromParams(params);
    const canonical = filterQueryString(parsed.filters);
    if (written.current === undefined) {
      written.current = canonical;
      if (params.toString() !== canonical) {
        router.replace(withQuery("/audit", canonical));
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

  function replaceUrl(next: FilterDraft) {
    const nextQuery = filterQueryString(next);
    if (nextQuery === written.current) return;
    written.current = nextQuery;
    router.replace(withQuery("/audit", nextQuery));
  }

  function updateDraft(next: FilterDraft) {
    setDraft(next);
    if (Object.keys(issues).length > 0) {
      setIssues(validateFilters(next).issues);
    }
    replaceUrl(next);
  }

  function change(key: FilterKey, value: string) {
    updateDraft({ ...draft, [key]: value });
  }

  function clear() {
    updateDraft(emptyFilters());
    setIssues({});
  }

  async function runQuery(query: Audit.Query) {
    setExported(undefined);
    const result = await runDetailed(() => client.audit.toolboxCalls(query));
    if ("failure" in result) return;
    setExported(result.value);
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = validateFilters(draft);
    setIssues(parsed.issues);
    if (Object.keys(parsed.issues).length > 0) {
      setFailedSubmit((count) => count + 1);
      return;
    }
    replaceUrl(parsed.filters);
    setLastQuery(parsed.query);
    await runQuery(parsed.query);
  }

  const columns: DataTableColumn<Audit.Call>[] = [
    {
      key: "tool",
      header: t("columns.tool"),
      render: (call) => (
        <Stack gap={0}>
          <Text size="sm" fw={500}>
            {call.tool}
          </Text>
          <Text size="xs" c="dimmed">
            {call.runID}
          </Text>
        </Stack>
      ),
    },
    {
      key: "toolbox",
      header: t("columns.toolbox"),
      render: (call) => (
        <Text size="sm" style={{ wordBreak: "break-word" }}>
          {formatToolboxCall(call)}
        </Text>
      ),
    },
    {
      key: "definitionHash",
      header: t("columns.definitionHash"),
      render: (call) => (
        <Text
          size="xs"
          style={{
            wordBreak: "break-all",
            fontFamily: "var(--mantine-font-family-monospace)",
          }}
        >
          {formatDefinitionHash(call)}
        </Text>
      ),
    },
    {
      key: "targets",
      header: t("columns.targets"),
      render: (call) => (
        <Text size="xs" style={{ wordBreak: "break-word" }}>
          {formatTargets(call.targets)}
        </Text>
      ),
    },
    {
      key: "approval",
      header: t("columns.approval"),
      render: (call) => (
        <Badge variant="light" color={approvalColor(call.approval)} size="sm">
          {t(`approval.${call.approval}`)}
        </Badge>
      ),
    },
    {
      key: "outcome",
      header: t("columns.outcome"),
      render: (call) => (
        <Badge
          variant="light"
          color={call.outcome === "ok" ? "green" : "red"}
          size="sm"
        >
          {t(`outcome.${call.outcome}`)}
        </Badge>
      ),
    },
    {
      key: "time",
      header: t("columns.time"),
      render: (call) => <Text size="xs">{call.time}</Text>,
    },
    {
      key: "duration",
      header: t("columns.duration"),
      align: "right",
      render: (call) => (
        <Text size="sm">{formatDuration(call.durationMs)}</Text>
      ),
    },
  ];

  const hasFilters = FILTER_KEYS.some((key) => draft[key].trim() !== "");
  const toolboxLoadError =
    toolboxes.data === undefined && toolboxes.error !== undefined
      ? errorMessage(toolboxes.error)
      : undefined;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <form noValidate onSubmit={(event) => void generate(event)}>
          <FormSection title={t("filters.title")} description={t("hint")}>
            <FieldIssueSummary issues={issues} id="audit-issues" />
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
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
              <Box id={fieldAnchorId("toolboxID")}>
                <Select
                  label={t("filters.toolboxID")}
                  placeholder={t("filters.toolboxPlaceholder")}
                  data={choices(
                    toolboxes.data ?? [],
                    draft.toolboxID ? [draft.toolboxID] : [],
                  )}
                  value={draft.toolboxID || null}
                  onChange={(value) => change("toolboxID", value ?? "")}
                  error={issues.toolboxID}
                  searchable
                  clearable
                />
              </Box>
              <Box id={fieldAnchorId("runID")}>
                <TextInput
                  label={t("filters.runID")}
                  placeholder={t("filters.runIDPlaceholder")}
                  value={draft.runID}
                  error={issues.runID}
                  onChange={(event) =>
                    change("runID", event.currentTarget.value)
                  }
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
            {toolboxLoadError && (
              <Alert color="yellow" title={t("toolboxLoadFailed")} role="alert">
                <Stack gap="sm">
                  <Text size="sm">{toolboxLoadError}</Text>
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    w="fit-content"
                    onClick={toolboxes.reload}
                  >
                    {tCommon("retry")}
                  </Button>
                </Stack>
              </Alert>
            )}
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
            <Stack gap="sm">
              <Text size="sm">{error}</Text>
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                loading={pending}
                disabled={pending || !lastQuery}
                onClick={() => lastQuery && void runQuery(lastQuery)}
              >
                {tCommon("retry")}
              </Button>
            </Stack>
          </Alert>
        )}
        {exported && (
          <Stack gap="md">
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
                  onClick={() => downloadExport(exported)}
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
                getRowKey={callRowKey}
                minWidth={900}
              />
            )}
          </Stack>
        )}
      </Stack>
    </PageContainer>
  );
}
