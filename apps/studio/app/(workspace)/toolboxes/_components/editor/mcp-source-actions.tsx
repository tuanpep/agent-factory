"use client";

import { Alert, Button, Group, List, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";
import { conflictFromFailure } from "../../_lib/toolbox-form";

type DiscoveredTool = { name: string; description: string };

/** Connection test (lists the server's tools) and sync (rebuilds the draft from live definitions). */
export function McpSourceActions({
  toolboxID,
  expectedDraftVersion,
  sourceID,
  dirty,
  onSynced,
  onConflict,
}: {
  toolboxID?: string;
  expectedDraftVersion?: number;
  sourceID: string;
  dirty: boolean;
  onSynced: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  const t = useTranslations("Toolboxes");
  const testAction = useAction();
  const syncAction = useAction();
  const [tested, setTested] = useState<DiscoveredTool[]>();
  const [testError, setTestError] = useState<string>();
  const [synced, setSynced] = useState<Toolbox.SyncDiff>();
  const [appFailures, setAppFailures] = useState<
    { toolName: string; reason: string }[]
  >([]);
  const [syncError, setSyncError] = useState<string>();

  const blockedReason = !toolboxID
    ? t("sources.mcpSaveFirst")
    : dirty
      ? t("sources.mcpDirtyHint")
      : undefined;
  const blocked = blockedReason !== undefined;

  async function handleTest() {
    if (!toolboxID || blocked || testAction.pending || syncAction.pending)
      return;
    setTestError(undefined);
    setTested(undefined);
    const result = await testAction.runDetailed(() =>
      client.toolbox.testSource(toolboxID, { sourceID }),
    );
    if ("failure" in result) {
      setTestError(mapError(result.failure).message);
      return;
    }
    setTested(result.value.tools);
  }

  async function handleSync() {
    if (!toolboxID || blocked || testAction.pending || syncAction.pending)
      return;
    setSyncError(undefined);
    setSynced(undefined);
    setAppFailures([]);
    const input =
      expectedDraftVersion === undefined
        ? { sourceID }
        : { sourceID, expectedDraftVersion };
    const result = await syncAction.runDetailed(() =>
      client.toolbox.sync(toolboxID, input),
    );
    if ("failure" in result) {
      const conflict = conflictFromFailure(result.failure);
      if (conflict) onConflict(conflict);
      setSyncError(
        conflict
          ? errorMessage(result.failure)
          : mapError(result.failure).message,
      );
      return;
    }
    setTested(undefined);
    setSynced(result.value.diff);
    setAppFailures(result.value.appFailures ?? []);
    onSynced(result.value.detail);
  }

  return (
    <Stack gap="xs">
      <Group gap="sm" align="center" wrap="wrap">
        <Button
          type="button"
          variant="default"
          onClick={() => void handleTest()}
          loading={testAction.pending}
          disabled={blocked || testAction.pending || syncAction.pending}
          title={blockedReason}
        >
          {t("sources.mcpTest")}
        </Button>
        <Button
          type="button"
          variant="default"
          onClick={() => void handleSync()}
          loading={syncAction.pending}
          disabled={blocked || testAction.pending || syncAction.pending}
          title={blockedReason}
        >
          {t("sources.mcpSync")}
        </Button>
      </Group>
      {blockedReason && (
        <Text size="xs" c="dimmed">
          {blockedReason}
        </Text>
      )}
      {testError && (
        <Alert color="red" title={t("sources.mcpTestFailed")} role="alert">
          <Text size="sm">{testError}</Text>
        </Alert>
      )}
      {tested && (
        <Alert
          color="green"
          title={t("sources.mcpTestSucceeded")}
          role="status"
        >
          {tested.length === 0 ? (
            <Text size="sm">{t("sources.mcpNoTools")}</Text>
          ) : (
            <Stack gap={4}>
              <Text size="sm">
                {t("sources.mcpToolCount", { count: tested.length })}
              </Text>
              <List size="sm">
                {tested.map((tool) => (
                  <List.Item key={tool.name}>
                    <Text span size="sm" ff="monospace">
                      {tool.name}
                    </Text>
                    {tool.description ? (
                      <Text span size="sm" c="dimmed">
                        {" — "}
                        {tool.description}
                      </Text>
                    ) : null}
                  </List.Item>
                ))}
              </List>
            </Stack>
          )}
        </Alert>
      )}
      {syncError && (
        <Alert color="red" title={t("sources.mcpSyncFailed")} role="alert">
          <Text size="sm">{syncError}</Text>
        </Alert>
      )}
      {appFailures.length > 0 && (
        <Alert color="yellow" title={t("sources.mcpAppsFailed")} role="alert">
          <List size="sm">
            {appFailures.map((failed) => (
              <List.Item key={failed.toolName}>
                <Text span size="sm" ff="monospace">
                  {failed.toolName}
                </Text>
                : {failed.reason}
              </List.Item>
            ))}
          </List>
        </Alert>
      )}
      {synced && (
        <Alert
          color="green"
          title={t("sources.mcpSyncSucceeded")}
          role="status"
        >
          {synced.tools.length === 0 ? (
            <Text size="sm">{t("sources.mcpSyncNoChanges")}</Text>
          ) : (
            <List size="sm">
              {synced.tools.map((change) => (
                <List.Item key={change.toolName}>
                  <Text span size="sm" ff="monospace">
                    {change.toolName}
                  </Text>
                  :{" "}
                  {change.before === null
                    ? t("sources.mcpSyncAdded")
                    : change.after === null
                      ? t("sources.mcpSyncRemoved")
                      : t("sources.mcpSyncChanged")}
                </List.Item>
              ))}
            </List>
          )}
        </Alert>
      )}
    </Stack>
  );
}
