"use client";

import {
  Alert,
  Button,
  FileButton,
  Group,
  Modal,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FieldIssueSummary } from "@/app/_components/field-issue-summary";
import { mapError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { manifestApi } from "../_lib/manifest-api";
import { MANIFEST_LABELS, parseAgentManifest } from "../_lib/manifest";

export function AgentManifestImportModal({
  opened,
  onClose,
  onImported,
}: {
  opened: boolean;
  onClose: () => void;
  onImported: (agent: AgentSpec.Info) => void;
}) {
  const t = useTranslations("Agents.manifest");
  const tComponents = useTranslations("Components");
  const importAction = useAction();
  const [documentText, setDocumentText] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();

  function reset() {
    setDocumentText("");
    setIssues({});
    setFailure(undefined);
  }

  function handleClose() {
    if (importAction.pending) return;
    reset();
    onClose();
  }

  function changeText(value: string) {
    setDocumentText(value);
    setIssues({});
    setFailure(undefined);
  }

  async function loadFile(file: File) {
    setIssues({});
    setFailure(undefined);
    try {
      setDocumentText(await file.text());
    } catch {
      setIssues({ manifest: t("errors.readFile") });
    }
  }

  async function handleImport() {
    if (importAction.pending) return;
    setFailure(undefined);
    const parsed = parseAgentManifest(documentText);
    if (!parsed.ok) {
      setIssues(
        "issues" in parsed
          ? parsed.issues
          : { manifest: t(`errors.${parsed.error}`) },
      );
      return;
    }
    setIssues({});
    const done = await importAction.runDetailed(() =>
      manifestApi.import(parsed.manifest),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setIssues(mapped.issues);
      setFailure(mapped.message);
      return;
    }
    reset();
    onImported(done.value);
    onClose();
  }

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={t("importTitle")}
      centered
      size="lg"
      closeOnClickOutside={!importAction.pending}
      closeOnEscape={!importAction.pending}
      withCloseButton={!importAction.pending}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("importHint")}
        </Text>
        <Group gap="sm">
          <FileButton
            accept=".yaml,.yml,.json,application/yaml,application/json,text/yaml"
            onChange={(file) => {
              if (file) void loadFile(file);
            }}
            disabled={importAction.pending}
            inputProps={{ "aria-label": t("chooseFile") }}
          >
            {(props) => (
              <Button
                {...props}
                type="button"
                variant="default"
                leftSection={<IconUpload size={16} aria-hidden />}
                loading={importAction.pending}
                disabled={importAction.pending}
              >
                {t("chooseFile")}
              </Button>
            )}
          </FileButton>
        </Group>
        <Textarea
          id="agent-manifest-import-text"
          label={t("manifestLabel")}
          description={t("manifestDescription")}
          value={documentText}
          onChange={(event) => changeText(event.currentTarget.value)}
          error={issueAt(issues, "manifest")}
          minRows={10}
          disabled={importAction.pending}
          spellCheck={false}
          styles={{
            input: {
              fontFamily: "var(--mantine-font-family-monospace)",
              fontSize: "var(--mantine-font-size-sm)",
            },
          }}
        />
        {failure && (
          <Alert color="red" title={t("failed")} role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        <FieldIssueSummary
          id="agent-manifest-import-issues"
          issues={issues}
          labels={MANIFEST_LABELS}
        />
        <Group justify="flex-end" gap="sm">
          <Button
            type="button"
            variant="default"
            onClick={handleClose}
            disabled={importAction.pending}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            loading={importAction.pending}
            disabled={importAction.pending}
            onClick={() => void handleImport()}
          >
            {t("import")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
