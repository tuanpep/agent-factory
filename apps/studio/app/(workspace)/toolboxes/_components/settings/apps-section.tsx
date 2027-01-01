"use client";

import {
  Alert,
  Button,
  Code,
  Group,
  Stack,
  Switch,
  Text,
  Textarea,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";
import { changedLines, interfaces, parseHosts } from "../../_lib/apps";

/** MCP apps of a toolbox: an admin's opt-in, the approved hosts, and each stored interface for review. */
export function AppsSection({
  detail,
  admin,
  onDetailChange,
}: {
  detail: Toolbox.Detail;
  admin: boolean;
  onDetailChange: (detail: Toolbox.Detail) => void;
}) {
  const t = useTranslations("Toolboxes.settings.apps");
  const [enabled, setEnabled] = useState(detail.apps?.enabled ?? false);
  const [text, setText] = useState((detail.apps?.hosts ?? []).join("\n"));
  const [failure, setFailure] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [review, setReview] = useState<{ tool: string; text: string }>();
  const action = useAction();
  const { hosts, invalid } = parseHosts(text);
  const apps = interfaces(detail);

  async function save() {
    if (action.pending || invalid.length) return;
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      client.toolbox.apps(detail.id, { enabled, hosts }),
    );
    if ("failure" in done) {
      setFailure(mapError(done.failure).message);
      return;
    }
    setSaved(true);
    onDetailChange(done.value);
  }

  /** Shown as text, never rendered: what the draft holds, or what changed against the published one. */
  async function show(tool: string, hash: string, published?: string) {
    setFailure(undefined);
    const done = await action.runDetailed(async () => {
      const draft = await client.toolbox.appResource(detail.id, hash);
      if (!published || published === hash) return draft.html;
      const before = await client.toolbox.appResource(detail.id, published);
      return changedLines(before.html, draft.html);
    });
    if ("failure" in done) setFailure(mapError(done.failure).message);
    else setReview({ tool, text: done.value });
  }

  return (
    <FormSection id="settings-apps" title={t("title")}>
      <Stack gap="sm">
        <Alert color="yellow" title={t("warningTitle")}>
          <Text size="sm">{t("warning")}</Text>
        </Alert>
        <Switch
          label={t("enabled")}
          checked={enabled}
          disabled={!admin}
          onChange={(event) => {
            setEnabled(event.currentTarget.checked);
            setSaved(false);
          }}
        />
        <Textarea
          label={t("hosts")}
          description={t("hostsHint")}
          value={text}
          disabled={!admin}
          autosize
          minRows={2}
          error={
            invalid.length
              ? t("invalidHosts", { hosts: invalid.join(", ") })
              : undefined
          }
          onChange={(event) => {
            setText(event.currentTarget.value);
            setSaved(false);
          }}
        />
        {apps.map((app) => (
          <Group key={app.tool} gap="sm" wrap="wrap">
            <Text size="sm" ff="monospace">
              {app.tool}
            </Text>
            <Text size="sm" c="dimmed">
              {t("size", { size: Math.ceil(app.size / 1024) })}
              {" · "}
              {app.hosts.length
                ? t("declares", { hosts: app.hosts.join(", ") })
                : t("declaresNone")}
            </Text>
            <Button
              type="button"
              variant="default"
              size="xs"
              onClick={() => void show(app.tool, app.hash, app.published)}
            >
              {app.published && app.published !== app.hash
                ? t("reviewChanges")
                : t("review")}
            </Button>
          </Group>
        ))}
        {review && (
          <Code block mah="20rem" style={{ overflow: "auto" }} tabIndex={0}>
            {review.text}
          </Code>
        )}
        {failure && (
          <Alert color="red" title={t("failed")} role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        {admin && (
          <Group gap="sm">
            <Button
              type="button"
              variant="default"
              loading={action.pending}
              disabled={action.pending || invalid.length > 0}
              onClick={() => void save()}
            >
              {t("save")}
            </Button>
            {saved && (
              <Text size="sm" c="green" role="status">
                {t("saved")}
              </Text>
            )}
          </Group>
        )}
      </Stack>
    </FormSection>
  );
}
