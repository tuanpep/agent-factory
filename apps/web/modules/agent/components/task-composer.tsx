"use client";

import { ActionIcon, Card, Group, Textarea, Tooltip } from "@mantine/core";
import { IconArrowUp } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import classes from "./agent.module.css";

/** The task box, pinned to the bottom of the page. Enter sends; Shift+Enter adds a line. */
export function TaskComposer({
  onSubmit,
}: {
  onSubmit: (task: string) => void;
}) {
  const t = useTranslations("Agent");
  const [draft, setDraft] = useState("");
  const task = draft.trim();

  function submit() {
    if (!task) return;
    setDraft("");
    onSubmit(task);
  }

  return (
    <Card
      component="form"
      className={classes.composer}
      p="xs"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Group gap="xs" align="end" wrap="nowrap">
        <Textarea
          aria-label={t("task")}
          placeholder={t("taskPlaceholder")}
          variant="unstyled"
          px="xs"
          autosize
          minRows={1}
          maxRows={8}
          flex={1}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <Tooltip label={t("run")}>
          <ActionIcon
            type="submit"
            variant="filled"
            size="lg"
            radius="xl"
            disabled={!task}
            aria-label={t("run")}
          >
            <IconArrowUp size={18} aria-hidden />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Card>
  );
}
