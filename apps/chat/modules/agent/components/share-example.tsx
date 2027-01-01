"use client";

import {
  Alert,
  Button,
  Loader,
  Modal,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import { SharedExample } from "@xone/contracts/shared-example";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

type ShareText = { task: string; answer: string; note: string };

/**
 * Offered after a rating. Shows the cleaned question and answer, lets the person edit them, and shares nothing until
 * they agree.
 */
export function ShareExample({ runID }: { runID: string }) {
  const t = useTranslations("Agent.share");
  const [opened, setOpened] = useState(false);
  const [text, setText] = useState<ShareText>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [shared, setShared] = useState(false);

  async function open() {
    setOpened(true);
    setText(undefined);
    setError(undefined);
    try {
      const preview = await client.run.exampleDraft(runID);
      setText({ task: preview.task, answer: preview.answer, note: "" });
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function share() {
    if (!text) return;
    setPending(true);
    setError(undefined);
    try {
      await client.run.shareExample(runID, {
        task: text.task,
        answer: text.answer,
        ...(text.note.trim() ? { note: text.note } : {}),
        consent: true,
      });
      setShared(true);
      setOpened(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  const field = (key: keyof ShareText, maxLength: number) => (
    <Textarea
      label={t(key)}
      value={text?.[key] ?? ""}
      maxLength={maxLength}
      autosize
      minRows={2}
      maxRows={10}
      onChange={(event) => {
        const value = event.currentTarget.value;
        setText((current) => current && { ...current, [key]: value });
      }}
    />
  );

  return (
    <>
      {shared ? (
        <Text size="xs" c="dimmed" role="status">
          {t("shared")}
        </Text>
      ) : (
        <Button
          type="button"
          size="compact-xs"
          variant="subtle"
          onClick={() => void open()}
        >
          {t("offer")}
        </Button>
      )}
      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title={t("title")}
      >
        <Stack gap="sm">
          <Text size="sm">{t("notice")}</Text>
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          {!text && !error && <Loader size="sm" />}
          {text && (
            <>
              {field("task", SharedExample.MAX_TASK)}
              {field("answer", SharedExample.MAX_ANSWER)}
              {field("note", SharedExample.MAX_NOTE)}
              <Button
                type="button"
                w="fit-content"
                loading={pending}
                disabled={!text.task.trim() || !text.answer.trim()}
                onClick={() => void share()}
              >
                {t("agree")}
              </Button>
            </>
          )}
        </Stack>
      </Modal>
    </>
  );
}
