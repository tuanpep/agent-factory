"use client";

import { ActionIcon, Box, Card, Group, Text, Textarea } from "@mantine/core";
import { IconArrowUp } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";

import { AgentPicker } from "./agent-picker";
import classes from "./workspace.module.css";

export function TaskComposer({
  agentChoice,
  draft,
  onDraftChange,
  onSubmit,
  busy,
  disabled = false,
  isSending,
  error,
}: {
  agentChoice?: {
    agents: Agent.Summary[];
    selected: string;
    onChange: (id: string) => void;
    locked: boolean;
  };
  draft: string;
  onDraftChange: (draft: string) => void;
  onSubmit: (task: string) => Promise<void>;
  busy: boolean;
  disabled?: boolean;
  isSending: boolean;
  error?: string | null;
}) {
  const t = useTranslations("Agent");
  const task = draft.trim();
  const cannotSend = busy || isSending || disabled;

  function submit() {
    if (!task || cannotSend) return;
    void onSubmit(task);
  }

  return (
    <Box>
      {agentChoice && <AgentPicker {...agentChoice} />}
      <Card withBorder p="xs" radius="lg" className={classes.composer}>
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
        <Group justify="flex-end">
          <ActionIcon
            type="button"
            variant="filled"
            size="lg"
            aria-label={isSending ? t("sending") : t("run")}
            disabled={!task || cannotSend}
            onClick={submit}
          >
            <IconArrowUp size={18} aria-hidden />
          </ActionIcon>
        </Group>
      </Card>
      {busy && !isSending && (
        <Text size="xs" c="dimmed" px="xs" mt="xs">
          {t("finishBeforeSend")}
        </Text>
      )}
      {error && (
        <Text size="sm" c="red" px="xs" mt="xs" role="alert">
          {t("sendErrorTitle")}: {error}
        </Text>
      )}
    </Box>
  );
}
