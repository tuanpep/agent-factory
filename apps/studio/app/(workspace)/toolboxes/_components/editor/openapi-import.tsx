"use client";

import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  List,
  Modal,
  Stack,
  Text,
} from "@mantine/core";
import type { OpenApi } from "@xone/contracts/openapi";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { JsonField } from "@/app/_components/json-field";
import { StatusBadge } from "@/app/_components/status-badge";
import { mapError } from "@/app/_lib/errors";
import { issueRows, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { applyToolboxImport, previewToolboxImport } from "../../_lib/queries";
import { conflictFromFailure } from "../../_lib/toolbox-form";

type ImportFailure = {
  title: string;
  message: string;
  issues: Issues;
};

function warningLine(warning: Toolbox.FieldError): string {
  const path = warning.path.join(".");
  return path ? `${path}: ${warning.message}` : warning.message;
}

export function OpenApiImportModal({
  opened,
  onClose,
  toolboxID,
  expectedDraftVersion,
  targetSourceName,
  onImported,
  onConflict,
}: {
  opened: boolean;
  onClose: () => void;
  toolboxID: string;
  expectedDraftVersion?: number;
  targetSourceName: string;
  onImported: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  const t = useTranslations("Toolboxes.operations.import");
  const tComponents = useTranslations("Components");
  const previewAction = useAction();
  const applyAction = useAction();
  const [step, setStep] = useState<"paste" | "preview" | "applied">("paste");
  const [documentText, setDocumentText] = useState("");
  const [documentError, setDocumentError] = useState<string>();
  const [parsedDocument, setParsedDocument] = useState<unknown>();
  const [result, setResult] = useState<OpenApi.Result>();
  const [selected, setSelected] = useState<string[]>([]);
  const [failure, setFailure] = useState<ImportFailure>();

  const pending = previewAction.pending || applyAction.pending;

  function reset() {
    setStep("paste");
    setDocumentText("");
    setDocumentError(undefined);
    setParsedDocument(undefined);
    setResult(undefined);
    setSelected([]);
    setFailure(undefined);
  }

  function handleClose() {
    if (pending) return;
    reset();
    onClose();
  }

  function handleFailure(cause: unknown, title: string) {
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
    setFailure({ title, message: mapped.message, issues: mapped.issues });
  }

  async function inspect() {
    const inputID = fieldAnchorId("openapiDocument");
    if (!documentText.trim()) {
      setDocumentError(t("empty"));
      document.getElementById(inputID)?.focus();
      return;
    }
    let openapi: unknown;
    try {
      openapi = JSON.parse(documentText);
    } catch {
      setDocumentError(t("invalidJson"));
      document.getElementById(inputID)?.focus();
      return;
    }
    setDocumentError(undefined);
    setFailure(undefined);
    setResult(undefined);
    setSelected([]);
    const done = await previewAction.runDetailed(() =>
      previewToolboxImport(toolboxID, { document: openapi }),
    );
    if ("failure" in done) {
      handleFailure(done.failure, t("previewFailed"));
      return;
    }
    setParsedDocument(openapi);
    setResult(done.value);
    setSelected(
      done.value.operations
        .filter((candidate) => candidate.compatible)
        .map((candidate) => candidate.key),
    );
    setStep("preview");
  }

  async function addSelected() {
    if (!parsedDocument || selected.length === 0) return;
    setFailure(undefined);
    const done = await applyAction.runDetailed(() =>
      applyToolboxImport(toolboxID, {
        document: parsedDocument,
        operations: selected,
        expectedDraftVersion,
      }),
    );
    if ("failure" in done) {
      handleFailure(done.failure, t("failed"));
      return;
    }
    setResult(done.value);
    setStep("applied");
    onImported(done.value.detail);
  }

  function backToPaste() {
    setStep("paste");
    setResult(undefined);
    setSelected([]);
    setFailure(undefined);
    setParsedDocument(undefined);
  }

  function toggle(key: string, checked: boolean) {
    setSelected((current) =>
      checked
        ? current.includes(key)
          ? current
          : [...current, key]
        : current.filter((item) => item !== key),
    );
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
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      <Stack gap="md">
        {step === "paste" && (
          <>
            <Text size="sm" c="dimmed">
              {t("pasteHint")}
            </Text>
            <JsonField
              id={fieldAnchorId("openapiDocument")}
              label={t("pasteLabel")}
              description={t("pasteDescription")}
              value={documentText}
              onChange={(value) => {
                setDocumentText(value);
                setDocumentError(undefined);
              }}
              error={documentError}
              minRows={10}
              disabled={previewAction.pending}
            />
            {failureAlert}
            <Group justify="flex-end" gap="sm">
              <Button
                type="button"
                variant="default"
                onClick={handleClose}
                disabled={previewAction.pending}
              >
                {t("cancel")}
              </Button>
              <Button
                type="button"
                onClick={() => void inspect()}
                loading={previewAction.pending}
                disabled={previewAction.pending}
              >
                {t("inspect")}
              </Button>
            </Group>
          </>
        )}

        {step === "preview" && result && (
          <>
            <Stack gap={2}>
              <Text size="sm">
                {t("infoTitle")}:{" "}
                <Text span fw={500}>
                  {result.info.title}
                </Text>
              </Text>
              <Text size="sm">
                {t("infoVersion")}: {result.info.version || t("infoNone")}
              </Text>
              <Text size="sm">
                {t("infoBaseUrl")}: {result.info.baseUrl ?? t("infoNone")}
              </Text>
              <Text size="sm" c="dimmed">
                {t("target", { name: targetSourceName })}
              </Text>
            </Stack>
            {result.warnings.length > 0 && (
              <Alert color="yellow" title={t("documentWarnings")}>
                <List size="sm">
                  {result.warnings.map((warning, index) => (
                    <List.Item key={index}>{warningLine(warning)}</List.Item>
                  ))}
                </List>
              </Alert>
            )}
            {failureAlert}
            <Stack gap="xs">
              <Text fw={600} size="sm">
                {t("operations")}
              </Text>
              {result.operations.length === 0 ? (
                <Text size="sm" c="dimmed">
                  {t("operationsEmpty")}
                </Text>
              ) : (
                <Stack gap="sm">
                  {result.operations.map((candidate) => (
                    <Box key={candidate.key}>
                      <Checkbox
                        checked={selected.includes(candidate.key)}
                        onChange={(event) =>
                          toggle(candidate.key, event.currentTarget.checked)
                        }
                        disabled={!candidate.compatible || applyAction.pending}
                        label={`${candidate.method} ${candidate.path} (${candidate.name})`}
                      />
                      <Stack gap={4} mt={4} pl={26}>
                        <Group gap="xs" wrap="wrap">
                          <Badge variant="light" color="gray" size="sm">
                            {candidate.method}
                          </Badge>
                          <StatusBadge kind="risk" value={candidate.risk} />
                          {!candidate.compatible && (
                            <Badge variant="light" color="gray" size="sm">
                              {t("incompatible")}
                            </Badge>
                          )}
                        </Group>
                        <Text size="sm" c="dimmed">
                          {candidate.description}
                        </Text>
                        {candidate.warnings.length > 0 && (
                          <List size="xs">
                            {candidate.warnings.map((warning, index) => (
                              <List.Item key={index}>
                                {warningLine(warning)}
                              </List.Item>
                            ))}
                          </List>
                        )}
                      </Stack>
                    </Box>
                  ))}
                </Stack>
              )}
            </Stack>
            <Group justify="space-between" align="center" gap="sm" wrap="wrap">
              <Text size="sm" c="dimmed">
                {t("selectedCount", { count: selected.length })}
              </Text>
              <Group gap="sm">
                <Button
                  type="button"
                  variant="default"
                  onClick={backToPaste}
                  disabled={applyAction.pending}
                >
                  {t("back")}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  onClick={handleClose}
                  disabled={applyAction.pending}
                >
                  {t("cancel")}
                </Button>
                <Button
                  type="button"
                  onClick={() => void addSelected()}
                  loading={applyAction.pending}
                  disabled={selected.length === 0 || applyAction.pending}
                >
                  {t("addSelected")}
                </Button>
              </Group>
            </Group>
          </>
        )}

        {step === "applied" && result && (
          <>
            <Alert color="green" title={t("saved")} role="status">
              <Stack gap={4}>
                <Text size="sm">
                  {t("imported", { count: result.imported.length })}
                </Text>
                {result.imported.length > 0 && (
                  <List size="sm">
                    {result.imported.map((key) => (
                      <List.Item key={key}>{key}</List.Item>
                    ))}
                  </List>
                )}
              </Stack>
            </Alert>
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
