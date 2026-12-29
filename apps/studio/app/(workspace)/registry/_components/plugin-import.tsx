"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  FileButton,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { AgentPlugin } from "@xone/contracts/agent-plugin";
import { PageHeader } from "@xone/ui/components/page-header";
import { IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";

import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, isUnauthorized } from "@/app/_lib/errors";
import { invalidate, useAction } from "@/app/_lib/use-request";
import { readPluginZip } from "../_lib/plugin-zip";

type Loaded = {
  upload: AgentPlugin.Upload;
  preview: AgentPlugin.Preview;
  applied: boolean;
};

const writable = (item: AgentPlugin.Item) =>
  item.action === "create" || item.action === "update";

/** What is listed together, in this order. */
const SECTIONS = [
  {
    key: "write",
    has: (item: AgentPlugin.Item) => writable(item),
  },
  {
    key: "conflict",
    has: (item: AgentPlugin.Item) => item.action === "conflict",
  },
  {
    key: "skipped",
    has: (item: AgentPlugin.Item) => item.action === "skipped",
  },
  {
    key: "unchanged",
    has: (item: AgentPlugin.Item) => item.action === "unchanged",
  },
] as const;

/** Upload a plugin zip, review what it would write, then write the chosen drafts. Nothing is published. */
export function PluginImportPage() {
  const t = useTranslations("Registry.plugin");
  const tRegistry = useTranslations("Registry");
  const reading = useAction();
  const applying = useAction();
  const [loaded, setLoaded] = useState<Loaded>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<string>();
  const pending = reading.pending || applying.pending;

  async function load(file: File) {
    setFailure(undefined);
    setLoaded(undefined);
    const done = await reading.runDetailed(async () => {
      const zip = await readPluginZip(file);
      if (!zip.ok) {
        const reason = t(`zipErrors.${zip.error}`);
        return {
          refused: zip.path === undefined ? reason : `${reason} (${zip.path})`,
        };
      }
      const upload = { source: file.name.slice(0, 500), files: zip.files };
      return { upload, preview: await client.plugin.preview(upload) };
    });
    if ("failure" in done) return setFailure(errorMessage(done.failure));
    if ("refused" in done.value) return setFailure(done.value.refused);
    const { upload, preview } = done.value;
    setLoaded({ upload, preview, applied: false });
    // An update that would replace an edit made here is only written when chosen.
    setSelected(
      new Set(
        preview.items
          .filter((item) => writable(item) && !item.edited)
          .map((item) => item.key),
      ),
    );
  }

  async function apply() {
    if (!loaded || pending) return;
    setFailure(undefined);
    // Unchanged items are not rewritten; naming them records which package version they now match.
    const items = loaded.preview.items
      .filter((item) => item.action === "unchanged" || selected.has(item.key))
      .map((item) => item.key);
    const done = await applying.runDetailed(() =>
      client.plugin.apply({ ...loaded.upload, items }),
    );
    if ("failure" in done) {
      // A 401 here opens the identity confirmation; the reader applies again after it.
      return setFailure(
        isUnauthorized(done.failure) ? t("reauth") : errorMessage(done.failure),
      );
    }
    invalidate("registry");
    invalidate("toolbox.list");
    done.value.items.forEach((item) => {
      if (item.applied && item.kind === "mcp")
        invalidate(`toolbox:${item.targetID}`);
    });
    setLoaded({ ...loaded, preview: done.value, applied: true });
  }

  function toggle(key: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  const preview = loaded?.preview;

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
        <Group>
          <FileButton
            accept=".zip,application/zip"
            onChange={(file) => {
              if (file) void load(file);
            }}
            disabled={pending}
            inputProps={{ "aria-label": t("chooseFile") }}
          >
            {(props) => (
              <Button
                {...props}
                type="button"
                variant="default"
                leftSection={<IconUpload size={16} aria-hidden />}
                loading={reading.pending}
                disabled={pending}
              >
                {t("chooseFile")}
              </Button>
            )}
          </FileButton>
        </Group>
        {failure && (
          <Alert color="red" title={t("failed")} role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        {preview && (
          <Stack gap="lg">
            <Text fw={500}>
              {preview.plugin.version === undefined
                ? preview.plugin.name
                : t("pluginVersion", {
                    name: preview.plugin.name,
                    version: preview.plugin.version,
                  })}
            </Text>
            {loaded.applied && (
              <Alert color="blue" role="status">
                {t("done", {
                  count: preview.items.filter((item) => item.applied).length,
                })}
              </Alert>
            )}
            {preview.items.length === 0 && <Text size="sm">{t("none")}</Text>}
            {SECTIONS.map((section) => {
              const items = preview.items.filter(section.has);
              if (items.length === 0) return null;
              return (
                <Stack key={section.key} gap="xs">
                  <Title order={2} size="h4">
                    {t(`sections.${section.key}`)}
                  </Title>
                  {items.map((item, index) => (
                    <PluginItem
                      key={`${item.key}:${index}`}
                      item={item}
                      applied={loaded.applied}
                      checked={selected.has(item.key)}
                      disabled={pending}
                      onChange={(checked) => toggle(item.key, checked)}
                    />
                  ))}
                </Stack>
              );
            })}
            {!loaded.applied && (
              <Group justify="flex-end">
                <Button
                  type="button"
                  loading={applying.pending}
                  disabled={pending || selected.size === 0}
                  onClick={() => void apply()}
                >
                  {t("apply", { count: selected.size })}
                </Button>
              </Group>
            )}
          </Stack>
        )}
      </Stack>
    </PageContainer>
  );
}

function PluginItem({
  item,
  applied,
  checked,
  disabled,
  onChange,
}: {
  item: AgentPlugin.Item;
  applied: boolean;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations("Registry.plugin");
  const href =
    item.targetID === undefined
      ? undefined
      : item.kind === "skill"
        ? `/registry/${item.targetID}`
        : `/toolboxes/${item.targetID}`;
  const status = item.applied
    ? `written.${item.action === "update" ? "update" : "create"}`
    : applied && writable(item)
      ? "written.not"
      : `actions.${item.action}`;

  return (
    <Card withBorder padding="sm" data-item={item.key}>
      <Stack gap={4}>
        <Group gap="xs" justify="space-between">
          {writable(item) && !applied ? (
            <Checkbox
              label={item.name}
              checked={checked}
              disabled={disabled}
              onChange={(event) => onChange(event.currentTarget.checked)}
            />
          ) : (
            <Text size="sm" fw={500}>
              {item.name}
            </Text>
          )}
          <Group gap="xs">
            <Badge variant="light" color="gray" size="sm">
              {t(`kinds.${item.kind}`)}
            </Badge>
            <Badge
              variant="light"
              color={item.action === "conflict" ? "red" : "gray"}
              size="sm"
            >
              {t(status)}
            </Badge>
          </Group>
        </Group>
        <Text size="xs" c="dimmed" style={{ wordBreak: "break-all" }}>
          {item.url ?? item.path}
        </Text>
        {item.reason && (
          <Text size="sm">
            {t(`reasons.${item.reason}`)}
            {/* The server's English detail says which rule was broken. */}
            {item.reason === "invalid" && item.message && (
              <Text span size="sm" c="dimmed" lang="en">
                {" "}
                {item.message}
              </Text>
            )}
          </Text>
        )}
        {item.files && item.files.length > 0 && (
          <Text size="sm" style={{ wordBreak: "break-all" }}>
            {t("files", { names: item.files.join(", ") })}
          </Text>
        )}
        {item.secretHeaders && (
          <Text size="sm">
            {t("secretHeaders", { names: item.secretHeaders.join(", ") })}
          </Text>
        )}
        {item.previous && (
          <Text size="xs" c="dimmed">
            {item.previous.version === undefined
              ? t("previous", { source: item.previous.source })
              : t("previousVersion", {
                  source: item.previous.source,
                  version: item.previous.version,
                })}
          </Text>
        )}
        {item.edited && !item.applied && (
          <Alert color="yellow" p="xs">
            {t("edited")}
          </Alert>
        )}
        {href && (
          <Anchor component={Link} href={href} size="sm">
            {t("openDraft")}
          </Anchor>
        )}
      </Stack>
    </Card>
  );
}
