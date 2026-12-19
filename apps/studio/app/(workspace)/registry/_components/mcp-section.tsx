"use client";

import {
  Alert,
  Button,
  Card,
  Code,
  Group,
  List,
  Loader,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { McpReview } from "@xone/contracts/mcp-review";
import type { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { PairsEditor } from "@/app/_components/pairs-editor";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  disallowedEnvReferences,
  headersFromRows,
  type McpDraft,
} from "../_lib/item-form";

const loadSettings = () => client.settings.get();

/** HTTP MCP server fields, connection test and discovered tool definition reviews. */
export function McpSection({
  itemID,
  legacy,
  draft,
  onChange,
  issues,
  readOnly,
  pending,
}: {
  itemID?: string;
  legacy: boolean;
  draft: McpDraft;
  onChange: (draft: McpDraft) => void;
  issues: Issues;
  readOnly: boolean;
  pending: boolean;
}) {
  const t = useTranslations("Registry");
  const tCommon = useTranslations("Common");
  const settings = useResource(Keys.settings.info, loadSettings);
  const loadReviews = useCallback(
    () =>
      itemID
        ? client.registry.reviews(itemID)
        : Promise.resolve([] as McpReview.Record[]),
    [itemID],
  );
  const reviews = useResource(
    Keys.registry.reviews(itemID ?? "new"),
    loadReviews,
  );
  const [testResult, setTestResult] = useState<Registry.McpTest>();
  const [testError, setTestError] = useState<string>();
  const testAction = useAction();
  const [acceptTarget, setAcceptTarget] = useState<McpReview.Record>();
  const [acceptNote, setAcceptNote] = useState("");
  const [acceptError, setAcceptError] = useState<string>();
  const [acceptedTool, setAcceptedTool] = useState<string>();
  const acceptAction = useAction();

  const fieldDisabled = readOnly || pending;
  const allowEnv = settings.data?.registry.allowEnv;
  const headersResult = headersFromRows(draft.headers);
  const currentHeaders =
    "headers" in headersResult ? headersResult.headers : {};
  const disallowed = allowEnv
    ? disallowedEnvReferences(currentHeaders, allowEnv)
    : [];

  const allowEnvText = settings.data
    ? allowEnv && allowEnv.length > 0
      ? t("mcp.allowEnv", { names: allowEnv.join(", ") })
      : t("mcp.allowEnvNone")
    : settings.error
      ? t("mcp.allowEnvFailed")
      : t("mcp.allowEnvLoading");

  async function handleTest() {
    if (!itemID || pending || testAction.pending) return;
    setTestError(undefined);
    setTestResult(undefined);
    const result = await testAction.runDetailed(() =>
      client.registry.test(itemID),
    );
    if ("failure" in result) {
      setTestError(mapError(result.failure).message);
      return;
    }
    setTestResult(result.value);
  }

  async function confirmAccept(): Promise<boolean> {
    if (!itemID || !acceptTarget || acceptAction.pending) return false;
    setAcceptError(undefined);
    const note = acceptNote.trim();
    const toolName = acceptTarget.toolName;
    const result = await acceptAction.runDetailed(() =>
      client.registry.acceptReview(itemID, toolName, note ? { note } : {}),
    );
    if ("failure" in result) {
      setAcceptError(mapError(result.failure).message);
      return false;
    }
    setAcceptedTool(toolName);
    setAcceptTarget(undefined);
    setAcceptNote("");
    invalidateEvent("registry.reviewAccepted");
    return true;
  }

  const fieldText =
    disallowed.length > 0
      ? t("mcp.disallowed", { names: disallowed.join(", ") })
      : undefined;

  return (
    <>
      {!legacy && (
        <FormSection id="mcp" title={t("sections.mcp")}>
          <TextInput
            id={fieldAnchorId("spec.prefix")}
            label={t("mcp.prefix")}
            description={
              itemID ? t("mcp.prefixImmutable") : t("mcp.prefixHint")
            }
            value={draft.prefix}
            onChange={(event) =>
              onChange({ ...draft, prefix: event.currentTarget.value })
            }
            error={issueAt(issues, "spec.prefix")}
            disabled={fieldDisabled}
            readOnly={Boolean(itemID)}
            required
          />
          <TextInput
            id={fieldAnchorId("spec.transport.url")}
            label={t("mcp.url")}
            description={t("mcp.urlHint")}
            value={draft.url}
            onChange={(event) =>
              onChange({ ...draft, url: event.currentTarget.value })
            }
            error={issueAt(issues, "spec.transport.url")}
            disabled={fieldDisabled}
            required
          />
          <Stack gap="xs" id={fieldAnchorId("spec.transport.headers")}>
            <Text size="sm" fw={500}>
              {t("mcp.headers")}
            </Text>
            <PairsEditor
              label={t("mcp.headers")}
              value={draft.headers}
              onChange={(headers) => onChange({ ...draft, headers })}
              error={issueAt(issues, "spec.transport.headers")}
              disabled={fieldDisabled}
            />
            <Text size="xs" c="dimmed">
              {t("mcp.headersHint")} <Code>{`\${env:NAME}`}</Code>
            </Text>
            <Group gap="xs" wrap="wrap">
              <Text size="xs" c="dimmed">
                {allowEnvText}
              </Text>
              {settings.error !== undefined && (
                <Button
                  type="button"
                  variant="subtle"
                  size="xs"
                  onClick={settings.reload}
                >
                  {tCommon("retry")}
                </Button>
              )}
            </Group>
            {fieldText && (
              <Alert color="yellow" role="alert">
                {fieldText}
              </Alert>
            )}
          </Stack>
          <Stack gap="xs">
            {!readOnly && (
              <Group gap="sm" align="center">
                <Button
                  type="button"
                  variant="default"
                  onClick={() => void handleTest()}
                  loading={testAction.pending}
                  disabled={!itemID || pending || testAction.pending}
                >
                  {t("mcp.test")}
                </Button>
                {!itemID && (
                  <Text size="xs" c="dimmed">
                    {t("mcp.testNewHint")}
                  </Text>
                )}
              </Group>
            )}
            {testError && (
              <Alert color="red" title={t("mcp.testFailed")} role="alert">
                {testError}
              </Alert>
            )}
            {testResult && (
              <Alert color="green" title={t("mcp.testSucceeded")} role="status">
                <Stack gap="xs">
                  <Text size="sm" fw={500}>
                    {t("mcp.toolCount", { count: testResult.tools.length })}
                  </Text>
                  {testResult.tools.length === 0 ? (
                    <Text size="sm">{t("mcp.noTools")}</Text>
                  ) : (
                    <List size="sm">
                      {testResult.tools.map((tool) => (
                        <List.Item key={tool.name}>
                          <Text span size="sm" fw={500} ff="monospace">
                            {tool.name}
                          </Text>
                          {tool.description ? ` — ${tool.description}` : ""}
                        </List.Item>
                      ))}
                    </List>
                  )}
                </Stack>
              </Alert>
            )}
          </Stack>
        </FormSection>
      )}
      <FormSection
        id="mcp-reviews"
        title={t("mcp.reviews")}
        description={t("mcp.reviewsHint")}
      >
        {acceptedTool && (
          <Alert color="green" role="status">
            {t("mcp.accepted", { tool: acceptedTool })}
          </Alert>
        )}
        {reviews.data === undefined && reviews.error === undefined ? (
          <Group gap="xs">
            <Loader size="sm" aria-hidden />
            <Text size="sm" c="dimmed">
              {t("mcp.reviewsLoading")}
            </Text>
          </Group>
        ) : reviews.error !== undefined && reviews.data === undefined ? (
          <Alert color="red" title={t("mcp.reviewsFailed")} role="alert">
            <Stack gap="sm">
              <Text size="sm">{errorMessage(reviews.error)}</Text>
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                onClick={reviews.reload}
              >
                {tCommon("retry")}
              </Button>
            </Stack>
          </Alert>
        ) : (reviews.data ?? []).length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("mcp.reviewsEmpty")}
          </Text>
        ) : (
          <Stack gap="sm">
            {(reviews.data ?? []).map((record) => (
              <Card
                key={`${record.serverID}:${record.toolName}`}
                withBorder
                padding="sm"
                radius="sm"
                data-review-state={record.state}
              >
                <Stack gap="xs">
                  <Group
                    justify="space-between"
                    align="flex-start"
                    gap="xs"
                    wrap="wrap"
                  >
                    <Stack gap={2} miw={0}>
                      <Group gap="xs" wrap="wrap">
                        <Text
                          size="sm"
                          fw={600}
                          ff="monospace"
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {record.toolName}
                        </Text>
                        <StatusBadge kind="mcpReview" value={record.state} />
                      </Group>
                      {record.remoteName !== record.toolName && (
                        <Text size="xs" c="dimmed">
                          {t("mcp.remoteName", { name: record.remoteName })}
                        </Text>
                      )}
                    </Stack>
                    {!readOnly && !legacy && record.state !== "approved" && (
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        onClick={() => {
                          setAcceptError(undefined);
                          setAcceptNote("");
                          setAcceptTarget(record);
                        }}
                      >
                        {t("mcp.accept")}
                      </Button>
                    )}
                  </Group>
                  {record.note && (
                    <Text size="xs" c="dimmed">
                      {t("mcp.note")}: {record.note}
                    </Text>
                  )}
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <Stack gap={2}>
                      <Text size="xs" fw={500}>
                        {t("mcp.baselineHash")}
                      </Text>
                      <Text
                        size="xs"
                        ff="monospace"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {record.baselineHash}
                      </Text>
                    </Stack>
                    <Stack gap={2}>
                      <Text size="xs" fw={500}>
                        {t("mcp.currentHash")}
                      </Text>
                      <Text
                        size="xs"
                        ff="monospace"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {record.currentHash}
                      </Text>
                    </Stack>
                  </SimpleGrid>
                  <Stack gap={4}>
                    <Text size="xs" fw={500}>
                      {t("mcp.baselineDefinition")}
                    </Text>
                    <ScrollArea.Autosize mah={220} type="auto">
                      <Code
                        block
                        style={{
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {JSON.stringify(record.baseline, null, 2)}
                      </Code>
                    </ScrollArea.Autosize>
                  </Stack>
                  <Stack gap={4}>
                    <Text size="xs" fw={500}>
                      {t("mcp.currentDefinition")}
                    </Text>
                    <ScrollArea.Autosize mah={220} type="auto">
                      <Code
                        block
                        style={{
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {JSON.stringify(record.current, null, 2)}
                      </Code>
                    </ScrollArea.Autosize>
                  </Stack>
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </FormSection>
      <ConfirmModal
        opened={Boolean(acceptTarget)}
        onClose={() => {
          if (!acceptAction.pending) {
            setAcceptTarget(undefined);
            setAcceptError(undefined);
            setAcceptNote("");
          }
        }}
        onConfirm={confirmAccept}
        title={t("mcp.acceptTitle")}
        confirmLabel={t("mcp.acceptConfirm")}
        color="blue"
        pending={acceptAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {acceptTarget
              ? t("mcp.acceptBody", { tool: acceptTarget.toolName })
              : ""}
          </Text>
          <TextInput
            label={t("mcp.acceptNote")}
            description={t("mcp.acceptNoteHint")}
            value={acceptNote}
            onChange={(event) => setAcceptNote(event.currentTarget.value)}
            maxLength={500}
            disabled={acceptAction.pending}
          />
          {acceptError && (
            <Alert color="red" title={t("mcp.acceptFailed")} role="alert">
              {acceptError}
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
    </>
  );
}
