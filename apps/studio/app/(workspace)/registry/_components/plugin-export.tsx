"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Fieldset,
  Group,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { AgentPlugin } from "@xone/contracts/agent-plugin";
import { PageHeader } from "@xone/ui/components/page-header";
import { IconDownload, IconPackageExport } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { errorMessage, fieldsOf } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  exportInput,
  matching,
  publishedMcpToolboxes,
  publishedSkills,
  type ExportChoice,
  type PluginExportForm,
  type PluginExportIssues,
} from "../_lib/plugin-export";
import { writePluginZip } from "../_lib/plugin-zip";

const loadSkills = () => client.registry.items().then(publishedSkills);
const loadServers = () => publishedMcpToolboxes(client.toolbox);

/** Choose published skills and MCP servers, review what the package holds, then download it. Changes nothing. */
export function PluginExportPage() {
  const t = useTranslations("Registry.pluginExport");
  const tRegistry = useTranslations("Registry");
  const skills = useResource("registry:plugin-export", loadSkills);
  const servers = useResource("toolbox.list:plugin-export", loadServers);
  const exporting = useAction();
  const [form, setForm] = useState<PluginExportForm>({
    name: "",
    version: "",
    description: "",
  });
  const [issues, setIssues] = useState<PluginExportIssues>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<AgentPlugin.Export>();
  const [failure, setFailure] = useState<string>();
  const full = selected.size >= AgentPlugin.MAX_EXPORT_ITEMS;

  // A report and its download describe what was asked, so any change to the question discards them.
  function change(patch: Partial<PluginExportForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setIssues({});
    setResult(undefined);
  }

  function toggle(id: string, checked: boolean) {
    setResult(undefined);
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (exporting.pending || selected.size === 0) return;
    setFailure(undefined);
    setResult(undefined);
    const asked = exportInput(form, selected);
    if ("issues" in asked) return setIssues(asked.issues);
    const done = await exporting.runDetailed(() =>
      client.plugin.export(asked.input),
    );
    if ("failure" in done) {
      const fields = fieldsOf(done.failure).map((field) => field.message);
      return setFailure(
        fields.length ? fields.join(" ") : errorMessage(done.failure),
      );
    }
    setResult(done.value);
  }

  async function download(exported: AgentPlugin.Export) {
    downloadBlob(
      await writePluginZip(exported.files),
      `${exported.plugin.name}.zip`,
    );
  }

  const groups = [
    { key: "skills", resource: skills },
    { key: "servers", resource: servers },
  ] as const;

  return (
    <PageContainer variant="registry">
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          breadcrumbs={
            <Anchor component={Link} href="/registry" size="sm">
              {tRegistry("title")}
            </Anchor>
          }
        />
        <Text size="sm" c="dimmed">
          {t("hint")}
        </Text>
        <form onSubmit={(event) => void submit(event)} noValidate>
          <Stack gap="lg">
            <TextInput
              label={t("name")}
              description={t("nameHint")}
              error={issues.name && t("nameError")}
              value={form.name}
              onChange={(event) => change({ name: event.currentTarget.value })}
              required
              autoComplete="off"
              spellCheck={false}
            />
            <TextInput
              label={t("version")}
              error={issues.version && t("versionError")}
              value={form.version}
              onChange={(event) =>
                change({ version: event.currentTarget.value })
              }
              autoComplete="off"
            />
            <Textarea
              label={t("description")}
              error={issues.description && t("descriptionError")}
              value={form.description}
              onChange={(event) =>
                change({ description: event.currentTarget.value })
              }
              autosize
              minRows={2}
            />
            <TextInput
              type="search"
              label={t("search")}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              // Enter filters nothing further; it must not export.
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
            {groups.map(({ key, resource }) => (
              <Fieldset key={key} legend={t(key)}>
                {resource.data === undefined ? (
                  <LoadState
                    error={
                      resource.error === undefined
                        ? undefined
                        : errorMessage(resource.error)
                    }
                    onRetry={resource.reload}
                  />
                ) : (
                  <Choices
                    choices={matching(resource.data, search)}
                    empty={
                      resource.data.length === 0
                        ? t(`${key}Empty`)
                        : t("noMatch")
                    }
                    selected={selected}
                    full={full}
                    onToggle={toggle}
                  />
                )}
              </Fieldset>
            ))}
            {failure && (
              <Alert color="red" title={t("failed")} role="alert">
                <Text size="sm">{failure}</Text>
              </Alert>
            )}
            <Group justify="space-between">
              <Text size="sm" role="status">
                {t(full ? "selectedFull" : "selected", {
                  count: selected.size,
                  max: AgentPlugin.MAX_EXPORT_ITEMS,
                })}
              </Text>
              <Button
                type="submit"
                leftSection={<IconPackageExport size={16} aria-hidden />}
                loading={exporting.pending}
                disabled={selected.size === 0}
              >
                {t("export")}
              </Button>
            </Group>
          </Stack>
        </form>
        {result && (
          <Report result={result} onDownload={() => void download(result)} />
        )}
      </Stack>
    </PageContainer>
  );
}

function Choices({
  choices,
  empty,
  selected,
  full,
  onToggle,
}: {
  choices: ExportChoice[];
  empty: string;
  selected: ReadonlySet<string>;
  full: boolean;
  onToggle: (id: string, checked: boolean) => void;
}) {
  if (choices.length === 0)
    return (
      <Text size="sm" c="dimmed">
        {empty}
      </Text>
    );
  return (
    <Stack gap="sm">
      {choices.map((choice) => (
        <Checkbox
          key={choice.id}
          label={choice.name}
          description={choice.description || undefined}
          checked={selected.has(choice.id)}
          disabled={full && !selected.has(choice.id)}
          onChange={(event) => onToggle(choice.id, event.currentTarget.checked)}
          styles={{ body: { minWidth: 0 }, label: { wordBreak: "break-word" } }}
        />
      ))}
    </Stack>
  );
}

function Report({
  result,
  onDownload,
}: {
  result: AgentPlugin.Export;
  onDownload: () => void;
}) {
  const t = useTranslations("Registry.pluginExport");
  const tPlugin = useTranslations("Registry.plugin");
  return (
    <Stack gap="md" aria-live="polite">
      <Title order={2} size="h4">
        {t("included", { count: result.included.length })}
      </Title>
      {result.included.length === 0 && (
        <Alert color="yellow">{t("nothingIncluded")}</Alert>
      )}
      {result.included.map((item) => (
        <Card
          key={`${item.kind}:${item.name}`}
          withBorder
          padding="sm"
          data-included={`${item.kind}:${item.name}`}
        >
          <Group gap="xs" justify="space-between">
            <Text size="sm" fw={500} style={{ wordBreak: "break-all" }}>
              {item.name}
            </Text>
            <Group gap="xs">
              <Badge variant="light" color="gray" size="sm">
                {tPlugin(`kinds.${item.kind}`)}
              </Badge>
              <Badge variant="light" color="gray" size="sm">
                {t("versionNumber", { version: item.version })}
              </Badge>
            </Group>
          </Group>
        </Card>
      ))}
      {result.omitted.length > 0 && (
        <>
          <Title order={2} size="h4">
            {t("omitted", { count: result.omitted.length })}
          </Title>
          {result.omitted.map((item, index) => (
            <Card
              key={index}
              withBorder
              padding="sm"
              data-omitted={item.name ?? item.id}
            >
              <Stack gap={4}>
                <Text size="sm" fw={500} style={{ wordBreak: "break-all" }}>
                  {item.name ?? item.id}
                </Text>
                {item.field && (
                  <Text size="xs" c="dimmed" style={{ wordBreak: "break-all" }}>
                    {t("field", { field: item.field })}
                  </Text>
                )}
                <Text size="sm">
                  {t(`reasons.${item.reason}`)}
                  {/* The server's English detail says which rule was broken. */}
                  {item.reason === "invalid" && (
                    <Text span size="sm" c="dimmed" lang="en">
                      {" "}
                      {item.message}
                    </Text>
                  )}
                </Text>
              </Stack>
            </Card>
          ))}
        </>
      )}
      {result.included.length > 0 && (
        <Group justify="flex-end">
          <Button
            type="button"
            leftSection={<IconDownload size={16} aria-hidden />}
            onClick={onDownload}
          >
            {t("download")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}
