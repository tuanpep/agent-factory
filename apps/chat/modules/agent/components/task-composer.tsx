"use client";

import { ActionIcon, Box, Button, Group, Text, Textarea } from "@mantine/core";
import { IconArrowUp, IconPlayerStopFilled } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";

import { AgentPicker } from "./agent-picker";
import type { RunStop } from "./run-actions";
import classes from "./workspace.module.css";

export function TaskComposer({
  agentChoice,
  draft,
  onDraftChange,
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
  onDraftChange: (draft: string) => void;
  onSubmit: (task: string) => Promise<void>;
  stop?: RunStop;
  disabled?: boolean;
  isSending: boolean;
  error?: string | null;
}) {
  const t = useTranslations("Agent");
  const task = draft.trim();
  const cannotSend = !!stop || isSending || disabled;

  function submit() {
    if (!task || cannotSend) return;
    void onSubmit(task);
  }

  return (
    <Box>
      {agentChoice && <AgentPicker {...agentChoice} />}
      <Box className={classes.composer}>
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
              disabled={!task || cannotSend}
              onClick={submit}
            >
              <IconArrowUp size={18} aria-hidden />
            </ActionIcon>
          )}
        </Group>
      </Box>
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
