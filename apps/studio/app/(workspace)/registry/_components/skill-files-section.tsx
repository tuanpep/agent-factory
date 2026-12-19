"use client";

import {
  Alert,
  Button,
  Card,
  Code,
  FileButton,
  Group,
  ScrollArea,
  Stack,
  Text,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import { IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { invalidateEvent } from "@/app/_lib/keys";
import { useAction } from "@/app/_lib/use-request";
import {
  downloadSkillFile,
  formatFileSize,
  MAX_SKILL_FILE_BYTES,
  SKILL_FILE_ACCEPT,
  uploadSkillFile,
  viewSkillFileText,
  type SkillFileIssue,
} from "../_lib/item-form";

/** Skill attachments: upload, extracted text view, original download and labelled remove. */
export function SkillFilesSection({
  itemID,
  files,
  onFilesChange,
  readOnly,
  disabled,
}: {
  itemID?: string;
  files: Registry.SkillFile[];
  onFilesChange: (files: Registry.SkillFile[]) => void;
  readOnly: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");
  const tCommon = useTranslations("Common");
  const [uploadError, setUploadError] = useState<string>();
  const [fileError, setFileError] = useState<{
    kind: "view" | "download" | "remove";
    message: string;
  }>();
  const [viewed, setViewed] = useState<Record<string, string>>({});
  const [viewing, setViewing] = useState<string>();
  const [viewingLoading, setViewingLoading] = useState<string>();
  const [downloading, setDownloading] = useState<string>();
  const [removeTarget, setRemoveTarget] = useState<Registry.SkillFile>();
  const [removeError, setRemoveError] = useState<string>();
  const uploadAction = useAction();
  const viewAction = useAction();
  const downloadAction = useAction();
  const removeAction = useAction();

  const canUpload = !readOnly && Boolean(itemID) && !disabled;
  const maxMegabytes = Math.round(MAX_SKILL_FILE_BYTES / (1024 * 1024));

  function issueMessage(issue: SkillFileIssue, name: string): string {
    switch (issue) {
      case "empty":
        return t("skill.errors.empty");
      case "tooLarge":
        return t("skill.errors.tooLarge", { count: maxMegabytes });
      case "unsupported":
        return t("skill.errors.unsupported");
      case "duplicate":
        return t("skill.errors.duplicate", { name });
    }
  }

  async function handleUpload(file: File) {
    if (!itemID || !canUpload) return;
    setUploadError(undefined);
    setFileError(undefined);
    const result = await uploadAction.runDetailed(() =>
      uploadSkillFile(
        client.registry,
        itemID,
        { name: file.name, size: file.size, blob: file },
        files.map((item) => item.name),
      ),
    );
    if ("failure" in result) {
      setUploadError(mapError(result.failure).message);
      return;
    }
    if ("issue" in result.value) {
      setUploadError(issueMessage(result.value.issue, file.name));
      return;
    }
    onFilesChange([...files, result.value.file]);
    invalidateEvent("registry.filesChanged");
  }

  async function handleView(file: Registry.SkillFile) {
    if (!itemID || disabled) return;
    if (viewing === file.id) {
      setViewing(undefined);
      return;
    }
    if (viewed[file.id] !== undefined) {
      setViewing(file.id);
      return;
    }
    setFileError(undefined);
    setViewingLoading(file.id);
    const result = await viewAction.runDetailed(() =>
      viewSkillFileText(client.registry, itemID, file.id),
    );
    setViewingLoading(undefined);
    if ("failure" in result) {
      setFileError({ kind: "view", message: errorMessage(result.failure) });
      return;
    }
    setViewed((last) => ({ ...last, [file.id]: result.value }));
    setViewing(file.id);
  }

  async function handleDownload(file: Registry.SkillFile) {
    if (!itemID || disabled) return;
    setFileError(undefined);
    setDownloading(file.id);
    const result = await downloadAction.runDetailed(() =>
      downloadSkillFile(client.registry, itemID, file),
    );
    setDownloading(undefined);
    if ("failure" in result) {
      setFileError({
        kind: "download",
        message: errorMessage(result.failure),
      });
    }
  }

  async function handleRemove(): Promise<boolean> {
    if (!itemID || !removeTarget) return false;
    setRemoveError(undefined);
    const result = await removeAction.runDetailed(() =>
      client.registry.removeFile(itemID, removeTarget.id),
    );
    if ("failure" in result) {
      setRemoveError(errorMessage(result.failure));
      return false;
    }
    const removedID = removeTarget.id;
    onFilesChange(files.filter((file) => file.id !== removedID));
    setViewed((last) => {
      const next = { ...last };
      delete next[removedID];
      return next;
    });
    if (viewing === removedID) setViewing(undefined);
    setRemoveTarget(undefined);
    invalidateEvent("registry.filesChanged");
    return true;
  }

  return (
    <>
      <FormSection
        id="files"
        title={t("sections.files")}
        description={t("skill.filesHint")}
        actions={
          !readOnly ? (
            <FileButton
              accept={SKILL_FILE_ACCEPT}
              onChange={(file) => {
                if (file) void handleUpload(file);
              }}
              disabled={!canUpload || uploadAction.pending}
              inputProps={{ "aria-label": t("skill.upload") }}
            >
              {(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="default"
                  size="sm"
                  leftSection={<IconUpload size={16} aria-hidden />}
                  loading={uploadAction.pending}
                  disabled={!canUpload || uploadAction.pending}
                >
                  {t("skill.upload")}
                </Button>
              )}
            </FileButton>
          ) : undefined
        }
      >
        <Text size="xs" c="dimmed">
          {t("skill.filesMax", { count: maxMegabytes })}
        </Text>
        {!itemID && !readOnly && (
          <Text size="sm" c="dimmed">
            {t("skill.uploadNewHint")}
          </Text>
        )}
        {uploadError && (
          <Alert color="red" title={t("skill.uploadFailed")} role="alert">
            {uploadError}
          </Alert>
        )}
        {fileError && (
          <Alert color="red" title={t("skill.failedTitle")} role="alert">
            {fileError.message}
          </Alert>
        )}
        {files.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("skill.empty")}
          </Text>
        ) : (
          <Stack gap="sm">
            {files.map((file) => (
              <Card key={file.id} withBorder padding="sm" radius="sm">
                <Stack gap="xs">
                  <Group justify="space-between" gap="xs" wrap="wrap">
                    <Stack gap={2} miw={0}>
                      <Text
                        size="sm"
                        fw={600}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {file.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {formatFileSize(file.size)} ·{" "}
                        {t("skill.chars", { count: file.chars })}
                      </Text>
                    </Stack>
                    <Group gap="xs" wrap="wrap">
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        aria-label={t("skill.viewTextLabel", {
                          name: file.name,
                        })}
                        onClick={() => void handleView(file)}
                        loading={viewingLoading === file.id}
                        disabled={disabled}
                      >
                        {viewing === file.id
                          ? t("skill.hideText")
                          : t("skill.viewText")}
                      </Button>
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        aria-label={t("skill.downloadLabel", {
                          name: file.name,
                        })}
                        onClick={() => void handleDownload(file)}
                        loading={downloading === file.id}
                        disabled={disabled}
                      >
                        {t("skill.download")}
                      </Button>
                      {!readOnly && (
                        <Button
                          type="button"
                          variant="subtle"
                          color="red"
                          size="xs"
                          aria-label={t("skill.removeLabel", {
                            name: file.name,
                          })}
                          onClick={() => {
                            setRemoveError(undefined);
                            setRemoveTarget(file);
                          }}
                          disabled={disabled || removeAction.pending}
                        >
                          {tCommon("delete")}
                        </Button>
                      )}
                    </Group>
                  </Group>
                  {viewing === file.id && viewed[file.id] !== undefined && (
                    <ScrollArea.Autosize mah={320} type="auto">
                      <Code
                        block
                        aria-label={t("skill.viewTextLabel", {
                          name: file.name,
                        })}
                        style={{
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {viewed[file.id]}
                      </Code>
                    </ScrollArea.Autosize>
                  )}
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </FormSection>
      <ConfirmModal
        opened={Boolean(removeTarget)}
        onClose={() => {
          if (!removeAction.pending) {
            setRemoveTarget(undefined);
            setRemoveError(undefined);
          }
        }}
        onConfirm={handleRemove}
        title={t("skill.removeTitle")}
        confirmLabel={tCommon("delete")}
        pending={removeAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {removeTarget
              ? t("skill.removeBody", { name: removeTarget.name })
              : ""}
          </Text>
          {removeError && (
            <Alert color="red" title={t("skill.removeFailed")} role="alert">
              {removeError}
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
    </>
  );
}
