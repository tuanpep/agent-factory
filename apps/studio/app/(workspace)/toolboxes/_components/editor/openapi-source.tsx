"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  List,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { JsonField } from "@/app/_components/json-field";
import { StatusBadge } from "@/app/_components/status-badge";
import { mapError } from "@/app/_lib/errors";
import { issueRows, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import {
  parseOpenApiDocument,
  syncChangeKind,
  syncOpenApiSource,
  type SyncChangeKind,
} from "../../_lib/openapi-sync";
import {
  conflictFromFailure,
  type OpenApiSourceDraft,
} from "../../_lib/toolbox-form";

const RISKS: Toolbox.Risk[] = ["read", "write", "destructive"];

type SyncFailure = {
  title: string;
  message: string;
  issues: Issues;
};

function operationSummary(operation: Toolbox.HttpOperation): string {
  return `${operation.method} ${operation.path} — ${operation.description}`;
}

function changeColor(kind: SyncChangeKind) {
  if (kind === "added") return "green";
  if (kind === "removed") return "red";
  return "yellow";
}

function updateActionField(
  action: Toolbox.OpenApiOverlayAction,
  patch: Partial<Toolbox.OpenApiOverlayUpdate>,
): Toolbox.OpenApiOverlayAction {
  const update: Record<string, unknown> = { ...action.update };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete update[key];
    else update[key] = value;
  }
  return { ...action, update: update as Toolbox.OpenApiOverlayUpdate };
}

function OverlayEditor({
  source,
  index,
  issues,
  readOnly,
  onUpdate,
}: {
  source: OpenApiSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  onUpdate: (patch: Partial<OpenApiSourceDraft>) => void;
}) {
  const t = useTranslations("Toolboxes.openapi.overlay");
  const at = `sources.${index}.overlay`;

  function setActions(actions: Toolbox.OpenApiOverlayAction[]) {
    onUpdate({ overlay: { ...source.overlay, actions } });
  }

  function updateAction(
    actionIndex: number,
    next: Toolbox.OpenApiOverlayAction,
  ) {
    setActions(
      source.overlay.actions.map((action, position) =>
        position === actionIndex ? next : action,
      ),
    );
  }

  return (
    <Stack gap="xs">
      <Text fw={600} size="sm">
        {t("title")}
      </Text>
      <Text size="sm" c="dimmed">
        {t("description")}
      </Text>
      {source.overlay.actions.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("empty")}
        </Text>
      ) : (
        <Stack gap="sm">
          {source.overlay.actions.map((action, actionIndex) => {
            const actionAt = `${at}.actions.${actionIndex}`;
            const include = action.update["x-xone-include"];
            const includeValue =
              include === undefined
                ? "default"
                : include
                  ? "include"
                  : "exclude";
            const risk = action.update["x-xone-risk"] ?? "default";
            return (
              <Card
                key={actionIndex}
                withBorder
                padding="sm"
                radius="sm"
                role="group"
                aria-label={t("action", { count: actionIndex + 1 })}
              >
                <Stack gap="sm">
                  <Group justify="space-between" align="flex-end" gap="sm">
                    <TextInput
                      style={{ flex: 1 }}
                      label={t("target")}
                      placeholder={t("targetPlaceholder")}
                      value={action.target}
                      onChange={(event) =>
                        updateAction(actionIndex, {
                          ...action,
                          target: event.currentTarget.value,
                        })
                      }
                      error={issues[`${actionAt}.target`]}
                      readOnly={readOnly}
                      autoComplete="off"
                    />
                    <Button
                      type="button"
                      variant="subtle"
                      color="red"
                      size="xs"
                      leftSection={<IconTrash size={14} aria-hidden />}
                      aria-label={t("remove", { count: actionIndex + 1 })}
                      onClick={() =>
                        setActions(
                          source.overlay.actions.filter(
                            (_, position) => position !== actionIndex,
                          ),
                        )
                      }
                      disabled={readOnly}
                    >
                      {t("removeButton")}
                    </Button>
                  </Group>
                  <SimpleGrid cols={{ base: 1, sm: 2 }}>
                    <Select
                      label={t("include")}
                      data={[
                        { value: "default", label: t("includeDefault") },
                        { value: "include", label: t("includeTrue") },
                        { value: "exclude", label: t("includeFalse") },
                      ]}
                      value={includeValue}
                      onChange={(value) => {
                        if (
                          value !== "default" &&
                          value !== "include" &&
                          value !== "exclude"
                        ) {
                          return;
                        }
                        updateAction(
                          actionIndex,
                          updateActionField(action, {
                            "x-xone-include":
                              value === "default"
                                ? undefined
                                : value === "include",
                          }),
                        );
                      }}
                      allowDeselect={false}
                      disabled={readOnly}
                      error={issues[`${actionAt}.update.x-xone-include`]}
                    />
                    <Select
                      label={t("risk")}
                      data={[
                        { value: "default", label: t("riskDefault") },
                        ...RISKS.map((value) => ({ value, label: value })),
                      ]}
                      value={risk}
                      onChange={(value) => {
                        if (value === null) return;
                        if (
                          value !== "default" &&
                          !(RISKS as readonly string[]).includes(value)
                        ) {
                          return;
                        }
                        updateAction(
                          actionIndex,
                          updateActionField(action, {
                            "x-xone-risk":
                              value === "default"
                                ? undefined
                                : (value as Toolbox.Risk),
                          }),
                        );
                      }}
                      allowDeselect={false}
                      disabled={readOnly}
                      error={issues[`${actionAt}.update.x-xone-risk`]}
                      comboboxProps={{ withinPortal: true }}
                    />
                    <TextInput
                      label={t("name")}
                      placeholder={t("namePlaceholder")}
                      value={action.update["x-xone-name"] ?? ""}
                      onChange={(event) =>
                        updateAction(
                          actionIndex,
                          updateActionField(action, {
                            "x-xone-name":
                              event.currentTarget.value.trim() === ""
                                ? undefined
                                : event.currentTarget.value,
                          }),
                        )
                      }
                      error={issues[`${actionAt}.update.x-xone-name`]}
                      readOnly={readOnly}
                      autoComplete="off"
                    />
                    <TagsInput
                      label={t("select")}
                      description={t("selectHint")}
                      value={action.update["x-xone-select"] ?? []}
                      onChange={(values) =>
                        updateAction(
                          actionIndex,
                          updateActionField(action, {
                            "x-xone-select":
                              values.length === 0 ? undefined : values,
                          }),
                        )
                      }
                      error={issues[`${actionAt}.update.x-xone-select`]}
                      clearable
                      disabled={readOnly}
                    />
                  </SimpleGrid>
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}
      <Button
        type="button"
        variant="default"
        size="xs"
        w="fit-content"
        leftSection={<IconPlus size={14} aria-hidden />}
        onClick={() =>
          setActions([...source.overlay.actions, { target: "", update: {} }])
        }
        disabled={readOnly}
      >
        {t("add")}
      </Button>
    </Stack>
  );
}

export function OpenApiSyncModal({
  opened,
  onClose,
  toolboxID,
  sourceID,
  sourceName,
  expectedDraftVersion,
  onSynced,
  onConflict,
}: {
  opened: boolean;
  onClose: () => void;
  toolboxID: string;
  sourceID: string;
  sourceName: string;
  expectedDraftVersion?: number;
  onSynced: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  const t = useTranslations("Toolboxes.openapi.sync");
  const tComponents = useTranslations("Components");
  const action = useAction();
  const [step, setStep] = useState<"document" | "diff">("document");
  const [documentText, setDocumentText] = useState("");
  const [documentError, setDocumentError] = useState<string>();
  const [fileName, setFileName] = useState<string>();
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof syncOpenApiSource>>>();
  const [failure, setFailure] = useState<SyncFailure>();

  function reset() {
    setStep("document");
    setDocumentText("");
    setDocumentError(undefined);
    setFileName(undefined);
    setResult(undefined);
    setFailure(undefined);
  }

  function handleClose() {
    if (action.pending) return;
    reset();
    onClose();
  }

  function handleFailure(cause: unknown) {
    const conflict = conflictFromFailure(cause);
    if (conflict) {
      onConflict(conflict);
      setFailure({
        title: t("conflictTitle"),
        message: t("conflict"),
        issues: {},
      });
      return;
    }
    const mapped = mapError(cause);
    setFailure({
      title: t("failedTitle"),
      message: mapped.message,
      issues: mapped.issues,
    });
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    try {
      setDocumentText(await file.text());
      setDocumentError(undefined);
    } catch {
      setDocumentError(t("invalidJson"));
    }
  }

  async function sync() {
    const parsed = parseOpenApiDocument(documentText);
    if ("error" in parsed) {
      setDocumentError(
        parsed.error === "empty" ? t("empty") : t("invalidJson"),
      );
      return;
    }
    setDocumentError(undefined);
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      syncOpenApiSource(toolboxID, sourceID, {
        document: parsed.document,
        ...(expectedDraftVersion === undefined ? {} : { expectedDraftVersion }),
      }),
    );
    if ("failure" in done) {
      handleFailure(done.failure);
      return;
    }
    setResult(done.value);
    setStep("diff");
    onSynced(done.value.detail);
  }

  const failureAlert = failure && (
    <Alert color="red" title={failure.title} role="alert">
      <Stack gap={4}>
        <Text size="sm">{failure.message}</Text>
        {Object.keys(failure.issues).length > 0 && (
          <List size="sm">
            {issueRows(failure.issues).map((row) => (
              <List.Item key={row.path}>
                {row.label}: {row.message}
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
    </Alert>
  );

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={t("title")}
      centered
      size="lg"
      closeOnClickOutside={!action.pending}
      closeOnEscape={!action.pending}
      withCloseButton={!action.pending}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      <Stack gap="md">
        {step === "document" && (
          <>
            <Text size="sm" c="dimmed">
              {t("hint", { name: sourceName })}
            </Text>
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t("fileLabel")}
              </Text>
              <input
                type="file"
                accept=".json,application/json"
                aria-label={t("fileLabel")}
                onChange={(event) => {
                  void handleFile(event.currentTarget.files?.[0]);
                }}
                disabled={action.pending}
              />
              {fileName && (
                <Text size="xs" c="dimmed">
                  {fileName}
                </Text>
              )}
            </Stack>
            <JsonField
              label={t("pasteLabel")}
              description={t("pasteDescription")}
              value={documentText}
              onChange={(value) => {
                setDocumentText(value);
                setDocumentError(undefined);
              }}
              error={documentError}
              minRows={10}
              disabled={action.pending}
            />
            {failureAlert}
            <Group justify="flex-end" gap="sm">
              <Button
                type="button"
                variant="default"
                onClick={handleClose}
                disabled={action.pending}
              >
                {t("cancel")}
              </Button>
              <Button
                type="button"
                onClick={() => void sync()}
                loading={action.pending}
                disabled={action.pending}
              >
                {t("sync")}
              </Button>
            </Group>
          </>
        )}

        {step === "diff" && result && (
          <>
            <Alert color="green" title={t("resultTitle")} role="status">
              <Text size="sm">
                {t("summary", { count: result.diff.length })}
              </Text>
            </Alert>
            {result.diff.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("noChanges")}
              </Text>
            ) : (
              <Stack gap="sm">
                {result.diff.map((change) => {
                  const kind = syncChangeKind(change);
                  return (
                    <Card key={change.name} withBorder padding="sm" radius="sm">
                      <Stack gap={4}>
                        <Group gap="xs" wrap="wrap">
                          <Badge
                            variant="light"
                            color={changeColor(kind)}
                            size="sm"
                          >
                            {t(kind)}
                          </Badge>
                          <Text fw={600} size="sm">
                            {change.name}
                          </Text>
                        </Group>
                        {change.before && (
                          <Text size="sm" c="dimmed">
                            {t("before")}: {operationSummary(change.before)}
                          </Text>
                        )}
                        {change.after && (
                          <Text size="sm">
                            {t("after")}: {operationSummary(change.after)}
                          </Text>
                        )}
                      </Stack>
                    </Card>
                  );
                })}
              </Stack>
            )}
            {failureAlert}
            <Group justify="flex-end">
              <Button type="button" onClick={handleClose}>
                {t("done")}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

export function OpenApiSourceDetails({
  source,
  index,
  issues,
  readOnly,
  toolboxID,
  expectedDraftVersion,
  dirty,
  onUpdate,
  onSynced,
  onConflict,
}: {
  source: OpenApiSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  toolboxID?: string;
  expectedDraftVersion?: number;
  dirty: boolean;
  onUpdate: (patch: Partial<OpenApiSourceDraft>) => void;
  onSynced: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  const t = useTranslations("Toolboxes.openapi");
  const [syncOpen, setSyncOpen] = useState(false);
  const syncReason = readOnly
    ? t("ownerHint")
    : !toolboxID || dirty
      ? t("saveFirst")
      : undefined;

  return (
    <>
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t("document")}
        </Text>
        <Text size="xs" c="dimmed" ff="monospace">
          {source.document.fileID}
        </Text>
        <Text size="xs" c="dimmed">
          {t("hash")}: {source.document.hash.slice(0, 12)}
        </Text>
        <Button
          type="button"
          variant="default"
          size="sm"
          w="fit-content"
          onClick={() => setSyncOpen(true)}
          disabled={syncReason !== undefined}
          title={syncReason}
        >
          {t("upload")}
        </Button>
      </Stack>

      <OverlayEditor
        source={source}
        index={index}
        issues={issues}
        readOnly={readOnly}
        onUpdate={onUpdate}
      />

      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t("operations.title")}
        </Text>
        {source.operations.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("operations.empty")}
          </Text>
        ) : (
          <Stack gap={4} role="list">
            {source.operations.map((operation, operationIndex) => (
              <Group key={operationIndex} gap="xs" role="listitem" wrap="wrap">
                <Badge variant="light" color="gray" size="sm">
                  {operation.method}
                </Badge>
                <Text size="sm" fw={500}>
                  {operation.name}
                </Text>
                <StatusBadge kind="risk" value={operation.risk} />
              </Group>
            ))}
          </Stack>
        )}
      </Stack>

      {syncOpen && toolboxID && (
        <OpenApiSyncModal
          opened={syncOpen}
          onClose={() => setSyncOpen(false)}
          toolboxID={toolboxID}
          sourceID={source.id}
          sourceName={source.name.trim() || t("untitled", { count: index + 1 })}
          expectedDraftVersion={expectedDraftVersion}
          onSynced={onSynced}
          onConflict={onConflict}
        />
      )}
    </>
  );
}
