"use client";

import {
  ActionIcon,
  Box,
  Button,
  CloseButton,
  Group,
  Text,
  Textarea,
} from "@mantine/core";
import {
  IconArrowUp,
  IconPaperclip,
  IconPlayerStopFilled,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";
import { Inputs } from "@xone/contracts/inputs";
import { RunInputForm } from "@xone/ui/components/run-input-form";
import { useRef, useState } from "react";

import { AgentPicker } from "./agent-picker";
import type { RunStop } from "./run-actions";
import classes from "./workspace.module.css";

export function TaskComposer({
  agentChoice,
  draft,
  attachments,
  runInput,
  inputValues,
  onDraftChange,
  onAttachmentsChange,
  onInputValuesChange,
  onSubmit,
  stop,
  disabled = false,
  isSending,
  error,
}: {
  agentChoice?: {
    agents: Agent.Summary[];
    selected: string;
    onChange: (id: string) => void;
    locked: boolean;
    pinnedAgentIDs?: string[];
    recentAgentIDs?: string[];
  };
  draft: string;
  attachments: File[];
  runInput?: Agent.Summary["input"];
  inputValues: Record<string, unknown>;
  onDraftChange: (draft: string) => void;
  onAttachmentsChange: (files: File[]) => void;
  onInputValuesChange: (values: Record<string, unknown>) => void;
  onSubmit: (
    task: string,
    attachments: File[],
    inputs?: Record<string, unknown>,
  ) => Promise<void>;
  stop?: RunStop;
  disabled?: boolean;
  isSending: boolean;
  error?: string | null;
}) {
  const t = useTranslations("Agent");
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const task = draft.trim();
  const cannotSend = !!stop || isSending || disabled;
  const canAttach = !isSending && !disabled;
  const fields = Inputs.formFields(runInput?.schema);
  const missingRequired = Inputs.missingRequired(fields, inputValues);
  const hasForm = runInput?.schema !== undefined;

  function addFiles(files: FileList | File[] | null) {
    if (!canAttach || !files) return;
    const next = [...attachments];
    for (const file of Array.from(files)) {
      const duplicate = next.some(
        (item) =>
          item.name === file.name &&
          item.size === file.size &&
          item.lastModified === file.lastModified,
      );
      if (!duplicate) next.push(file);
    }
    onAttachmentsChange(next);
  }

  function removeAttachment(index: number) {
    onAttachmentsChange(attachments.filter((_, at) => at !== index));
  }

  function submit() {
    const fallback = task || attachments.map((file) => file.name).join(", ");
    const text = hasForm ? task : fallback;
    if (
      (!text && attachments.length === 0 && !hasForm) ||
      missingRequired.length > 0 ||
      cannotSend
    )
      return;
    const inputs = hasForm ? Inputs.collect(fields, inputValues) : undefined;
    void onSubmit(text, attachments, inputs);
  }

  return (
    <Box>
      {agentChoice && <AgentPicker {...agentChoice} />}
      <Box
        className={`${classes.composer} ${dragging ? classes.dragging : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (canAttach) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
      >
        {hasForm && (
          <Box px="sm" pt="sm">
            <RunInputForm
              fields={fields}
              values={inputValues}
              onChange={onInputValuesChange}
              disabled={isSending || disabled}
            />
          </Box>
        )}
        <Textarea
          classNames={{ input: classes["composer-input"] }}
          aria-label={t("task")}
          placeholder={t("taskPlaceholder")}
          variant="unstyled"
          autosize
          minRows={1}
          maxRows={6}
          size="md"
          value={draft}
          readOnly={isSending}
          onChange={(event) => onDraftChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              submit();
            }
          }}
        />
        {attachments.length > 0 && (
          <Group gap="xs" px="sm" pb="xs" wrap="wrap">
            {attachments.map((file, index) => (
              <Group
                key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                gap={4}
                wrap="nowrap"
                className={classes["attachment-chip"]}
              >
                <IconPaperclip size={12} aria-hidden />
                <Text size="xs" truncate maw={200}>
                  {file.name}
                </Text>
                <CloseButton
                  size="xs"
                  variant="transparent"
                  aria-label={t("removeAttachment", { filename: file.name })}
                  onClick={() => removeAttachment(index)}
                />
              </Group>
            ))}
          </Group>
        )}
        <Group justify="space-between" wrap="nowrap">
          {canAttach ? (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                accept={
                  runInput?.files?.accept.length
                    ? runInput.files.accept.join(",")
                    : undefined
                }
                onChange={(event) => {
                  addFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
              <ActionIcon
                type="button"
                variant="subtle"
                color="gray"
                size="lg"
                aria-label={t("addAttachment")}
                onClick={() => fileInput.current?.click()}
              >
                <IconPaperclip size={18} aria-hidden />
              </ActionIcon>
            </>
          ) : (
            <Box />
          )}
          {stop ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              loading={stop.stopping}
              leftSection={<IconPlayerStopFilled size={16} aria-hidden />}
              onClick={stop.onStop}
            >
              {stop.stopping ? t("stopping") : t("stop")}
            </Button>
          ) : (
            <ActionIcon
              type="button"
              variant="filled"
              size="lg"
              aria-label={isSending ? t("sending") : t("run")}
              loading={isSending}
              disabled={
                missingRequired.length > 0 ||
                (!task && attachments.length === 0 && !hasForm) ||
                cannotSend
              }
              onClick={submit}
            >
              <IconArrowUp size={18} aria-hidden />
            </ActionIcon>
          )}
        </Group>
      </Box>
      {dragging && (
        <Text size="xs" c="dimmed" px="sm" mt="xs">
          {t("dropFiles")}
        </Text>
      )}
      {stop && !isSending && (
        <Text size="xs" c="dimmed" px="sm" mt="sm">
          {t("finishBeforeSend")}
        </Text>
      )}
      {stop?.error && (
        <Text size="sm" c="red" px="sm" mt="sm" role="alert">
          {stop.error}
        </Text>
      )}
      {error && (
        <Text size="sm" c="red" px="sm" mt="sm" role="alert">
          {t("sendErrorTitle")}: {error}
        </Text>
      )}
    </Box>
  );
}
