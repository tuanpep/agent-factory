"use client";

import { Button, Group, Paper, Stack, Text, TextInput } from "@mantine/core";
import { IconMessageCircle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode, type Ref } from "react";

import { RunSettledNotice, useSettled, type RunSettled } from "./run-settled";
import { useAnswerFocus } from "./use-answer-focus";

/** A question the agent asked. Without `onAnswer` it cannot be answered here. */
export function RunQuestion({
  agentName,
  question,
  choices,
  onAnswer,
  load,
}: {
  agentName: string;
  question: string;
  choices?: readonly string[];
  /** Resolves with the stored decision when the answer found the question closed. */
  onAnswer?: (answer: string) => Promise<unknown>;
  /** Reads the stored decision, should the question have been closed already. */
  load?: () => Promise<RunSettled | undefined>;
}) {
  const t = useTranslations("RunOutcome.question");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ref, answered } = useAnswerFocus();
  const [settled, accept] = useSettled(load);

  async function submit(value: string) {
    const trimmed = value.trim();
    if (!trimmed || !onAnswer) return;
    answered();
    setSending(trimmed);
    setError(null);
    await onAnswer(trimmed).then(accept, (cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSending(null);
    });
  }

  return (
    <QuestionFrame agentName={agentName} question={question} prompt={ref}>
      {!settled && onAnswer && choices && choices.length > 0 && (
        <Group gap="sm">
          {choices.map((choice) => (
            <Button
              key={choice}
              size="xs"
              variant="default"
              loading={sending === choice}
              disabled={sending !== null && sending !== choice}
              onClick={() => void submit(choice)}
            >
              {choice}
            </Button>
          ))}
        </Group>
      )}
      {settled && <RunSettledNotice settled={settled} />}
      {!settled && onAnswer && (
        <Group gap="sm" align="end">
          <TextInput
            size="xs"
            flex={1}
            aria-label={t("placeholder")}
            placeholder={t("placeholder")}
            value={answer}
            onChange={(event) => setAnswer(event.currentTarget.value)}
            disabled={sending !== null}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void submit(answer);
              }
            }}
          />
          <Button
            size="xs"
            loading={sending === answer.trim() && answer.trim() !== ""}
            disabled={!answer.trim() || sending !== null}
            onClick={() => void submit(answer)}
          >
            {t("send")}
          </Button>
        </Group>
      )}
      {error && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
    </QuestionFrame>
  );
}

/** A question the run no longer waits on, with what came back. */
export function RunQuestionRecord({
  agentName,
  question,
  answer,
  timedOut,
}: {
  agentName: string;
  question: string;
  answer: string | null;
  timedOut: boolean;
}) {
  const t = useTranslations("RunOutcome");
  return (
    <QuestionFrame agentName={agentName} question={question}>
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        <Text span c="dimmed">
          {t("question.yourAnswer")}:{" "}
        </Text>
        <Text span fw={500}>
          {answer ??
            (timedOut ? t("decision.timedOut") : t("question.unanswered"))}
        </Text>
      </Text>
    </QuestionFrame>
  );
}

function QuestionFrame({
  agentName,
  question,
  prompt,
  children,
}: {
  agentName: string;
  question: string;
  /** Set while the question waits for an answer. */
  prompt?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const t = useTranslations("RunOutcome.question");
  return (
    <Paper
      p="md"
      bg="var(--mantine-color-blue-light)"
      withBorder={false}
      role="group"
      aria-label={t("title")}
      ref={prompt}
      tabIndex={prompt ? -1 : undefined}
      data-run-prompt={prompt ? true : undefined}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          <IconMessageCircle size={14} aria-hidden /> {t("title")} · {agentName}
        </Text>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {question}
        </Text>
        {children}
      </Stack>
    </Paper>
  );
}
