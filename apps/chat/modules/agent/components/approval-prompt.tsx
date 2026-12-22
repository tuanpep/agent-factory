"use client";

import {
  Button,
  Checkbox,
  Code,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import {
  IconCheck,
  IconChecks,
  IconMessageCircle,
  IconX,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { errorMessage } from "../lib/format";
import { prettyJson } from "../lib/format";
import type { OnReply } from "../lib/reply";
import type { QuestionExchange } from "../lib/run-state";
import { AgentAnswer } from "./agent-answer";

/** Asks the user to allow one tool call. The run waits until they answer. */
export function ApprovalPrompt({
  tool,
  agentName,
  request,
  arguments: args,
  onReply,
}: {
  tool: string;
  agentName: string;
  request: Permission.Request;
  arguments: string;
  onReply: OnReply;
}) {
  const t = useTranslations("Agent");
  const [sending, setSending] = useState<Permission.Reply | null>(null);
  const [feedback, setFeedback] = useState("");
  const [remember, setRemember] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editedArguments, setEditedArguments] = useState(args);
  const [error, setError] = useState<string | null>(null);
  const hasWildcard = request.resources.some((resource) =>
    /[?*]/.test(resource),
  );
  const changed = editedArguments.trim() !== args.trim();

  async function reply(value: Permission.Reply) {
    setSending(value);
    setError(null);
    let edit: Permission.Edit | undefined;
    if (value !== "reject" && changed) {
      try {
        JSON.parse(editedArguments);
      } catch {
        setError(t("invalidArguments"));
        setSending(null);
        return;
      }
      edit = { arguments: editedArguments };
    }
    // On success the run's next event replaces this prompt.
    const message = value === "reject" ? feedback.trim() : "";
    await onReply(
      request.id,
      value,
      message || undefined,
      value === "always" && remember && !hasWildcard ? true : undefined,
      edit,
    ).catch((cause: unknown) => {
      setError(errorMessage(cause));
      setSending(null);
    });
  }

  return (
    <Paper
      p="md"
      bg="var(--mantine-color-orange-light)"
      withBorder={false}
      role="group"
      aria-label={t("approvalTitle")}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {t("approvalTitle")} · {agentName}
        </Text>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {t("approvalPrompt", {
            tool,
            resources: request.resources.join(", ") || t("approvalNoResources"),
          })}
        </Text>
        <Stack gap={4}>
          <Group justify="space-between" gap="xs">
            <Text size="xs" fw={500}>
              {t("arguments")}
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              disabled={sending !== null}
              onClick={() => setEditing(!editing)}
            >
              {editing ? t("previewArguments") : t("editArguments")}
            </Button>
          </Group>
          {editing ? (
            <Textarea
              size="xs"
              aria-label={t("editArguments")}
              autosize
              minRows={3}
              maxRows={10}
              value={editedArguments}
              onChange={(event) =>
                setEditedArguments(event.currentTarget.value)
              }
              disabled={sending !== null}
            />
          ) : (
            args.trim() !== "{}" && (
              <Code
                block
                mah="9rem"
                tabIndex={0}
                aria-label={t("arguments")}
                style={{ overflow: "auto" }}
              >
                {prettyJson(args)}
              </Code>
            )
          )}
        </Stack>
        <Group gap="sm">
          <Button
            variant="filled"
            size="xs"
            leftSection={<IconCheck size={14} aria-hidden />}
            loading={sending === "once"}
            disabled={sending !== null && sending !== "once"}
            onClick={() => void reply("once")}
          >
            {t("approve")}
          </Button>
          <Button
            size="xs"
            variant="default"
            color="red"
            leftSection={<IconX size={14} aria-hidden />}
            loading={sending === "reject"}
            disabled={sending !== null && sending !== "reject"}
            onClick={() => void reply("reject")}
          >
            {t("reject")}
          </Button>
        </Group>
        <details>
          <summary>{t("approvalOptions")}</summary>
          <Stack gap="sm" mt="xs">
            <TextInput
              size="xs"
              aria-label={t("feedbackLabel")}
              placeholder={t("feedbackPlaceholder")}
              maxLength={2000}
              value={feedback}
              onChange={(event) => setFeedback(event.currentTarget.value)}
              disabled={sending !== null}
            />
            <Text size="xs">{t("approvalScope")}</Text>
            {request.resources.length === 0 && (
              <Text size="xs">{t("savedToolScope")}</Text>
            )}
            {hasWildcard && <Text size="xs">{t("savedPatternScope")}</Text>}
            <Checkbox
              size="xs"
              label={t("savedApprovalScope", { agent: agentName })}
              checked={remember}
              onChange={(event) => setRemember(event.currentTarget.checked)}
              disabled={sending !== null || hasWildcard}
            />
            <Button
              size="xs"
              variant="default"
              leftSection={<IconChecks size={14} aria-hidden />}
              loading={sending === "always"}
              disabled={sending !== null && sending !== "always"}
              onClick={() => void reply("always")}
            >
              {t("approveAlways")}
            </Button>
          </Stack>
        </details>
        {error && (
          <Text size="xs" c="red" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** A past ask_user question and answer, read-only, when an old conversation is loaded. */
export function QuestionHistory({
  agentName,
  exchange,
  showText,
}: {
  agentName: string;
  exchange: QuestionExchange;
  showText: boolean;
}) {
  const t = useTranslations("Agent");
  const answer =
    exchange.answer ??
    (exchange.timedOut ? t("timedOut") : t("questionUnanswered"));
  return (
    <Stack gap="md">
      {showText && exchange.text && <AgentAnswer answer={exchange.text} />}
      <Paper
        p="md"
        bg="var(--mantine-color-blue-light)"
        withBorder={false}
        role="group"
        aria-label={t("questionTitle")}
      >
        <Stack gap="sm">
          <Text size="sm" fw={600}>
            <IconMessageCircle size={14} aria-hidden /> {t("questionTitle")} ·{" "}
            {agentName}
          </Text>
          <Text size="sm" style={{ overflowWrap: "anywhere" }}>
            {exchange.request.question}
          </Text>
          <Text size="sm" style={{ overflowWrap: "anywhere" }}>
            <Text span c="dimmed">
              {t("yourAnswer")}:{" "}
            </Text>
            <Text span fw={500}>
              {answer}
            </Text>
          </Text>
        </Stack>
      </Paper>
    </Stack>
  );
}

/** Asks the user a question from the built-in `ask_user` tool. The run waits for the answer. */
export function QuestionPrompt({
  agentName,
  request,
  onAnswer,
}: {
  agentName: string;
  request: Permission.Question;
  onAnswer: (requestID: string, answer: string) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSending(trimmed);
    setError(null);
    await onAnswer(request.id, trimmed).catch((cause: unknown) => {
      setError(errorMessage(cause));
      setSending(null);
    });
  }

  return (
    <Paper
      p="md"
      bg="var(--mantine-color-blue-light)"
      withBorder={false}
      role="group"
      aria-label={t("questionTitle")}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          <IconMessageCircle size={14} aria-hidden /> {t("questionTitle")} ·{" "}
          {agentName}
        </Text>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {request.question}
        </Text>
        {request.choices && request.choices.length > 0 && (
          <Group gap="sm">
            {request.choices.map((choice) => (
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
        <Group gap="sm" align="end">
          <TextInput
            size="xs"
            flex={1}
            aria-label={t("answerPlaceholder")}
            placeholder={t("answerPlaceholder")}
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
            {t("answer")}
          </Button>
        </Group>
        {error && (
          <Text size="xs" c="red" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
