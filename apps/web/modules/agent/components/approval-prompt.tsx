"use client";

import {
  Button,
  Checkbox,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import { IconCheck, IconChecks, IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

/** Asks the user to allow one tool call. The run waits until they answer. */
export function ApprovalPrompt({
  tool,
  request,
  onReply,
}: {
  tool: string;
  request: Permission.Request;
  onReply: (
    requestID: string,
    reply: Permission.Reply,
    message?: string,
    remember?: boolean,
  ) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const [sending, setSending] = useState<Permission.Reply | null>(null);
  const [feedback, setFeedback] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reply(value: Permission.Reply) {
    setSending(value);
    setError(null);
    // On success the run's next event replaces this prompt.
    const message = value === "reject" ? feedback.trim() : "";
    await onReply(
      request.id,
      value,
      message || undefined,
      value === "always" && remember ? true : undefined,
    ).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSending(null);
    });
  }

  const choices = [
    { value: "once", label: t("approve"), icon: IconCheck, variant: "filled" },
    {
      value: "always",
      label: t("approveAlways"),
      icon: IconChecks,
      variant: "default",
    },
    {
      value: "reject",
      label: t("reject"),
      icon: IconX,
      variant: "default",
      color: "red",
    },
  ] as const;

  return (
    <Paper
      mx="sm"
      mb="sm"
      p="sm"
      bg="var(--mantine-color-orange-light)"
      withBorder={false}
      role="group"
      aria-label={t("approvalTitle")}
    >
      <Stack gap="xs">
        <Text size="sm">
          {t("approvalPrompt", {
            tool,
            resources: request.resources.join(", "),
          })}
        </Text>
        <TextInput
          size="xs"
          aria-label={t("feedbackLabel")}
          placeholder={t("feedbackPlaceholder")}
          maxLength={2000}
          value={feedback}
          onChange={(event) => setFeedback(event.currentTarget.value)}
          disabled={sending !== null}
        />
        <Group gap="xs">
          {choices.map(({ value, label, icon: ChoiceIcon, ...style }) => (
            <Button
              key={value}
              size="xs"
              {...style}
              leftSection={<ChoiceIcon size={14} aria-hidden />}
              loading={sending === value}
              disabled={sending !== null && sending !== value}
              onClick={() => reply(value)}
            >
              {label}
            </Button>
          ))}
        </Group>
        <Checkbox
          size="xs"
          label={t("rememberForAgent")}
          checked={remember}
          onChange={(event) => setRemember(event.currentTarget.checked)}
          disabled={sending !== null}
        />
        {error && (
          <Text size="xs" c="red" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
