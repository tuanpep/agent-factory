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
import { IconCheck, IconChecks, IconPencil, IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { prettyJson } from "./run-call";
import { RunSettledNotice, useSettled, type RunSettled } from "./run-settled";
import { useAnswerFocus } from "./use-answer-focus";

export type RunApprovalReply = "once" | "always" | "reject";

/**
 * A tool call that waits to be allowed. Without `onReply` it only shows what is asked, for a reader who cannot
 * answer it there.
 */
export function RunApproval({
  tool,
  agentName,
  resources,
  arguments: args,
  edited = false,
  simple = false,
  fromApp = false,
  onReply,
  load,
}: {
  tool: string;
  agentName: string;
  resources: readonly string[];
  arguments: string;
  /** The person changed the call, so it is asked about again. */
  edited?: boolean;
  /** Chat's end-user prompt: the decision and the values it depends on, without builder controls. */
  simple?: boolean;
  /** An MCP app asked for the call, not the agent. A string names the app's toolbox. */
  fromApp?: boolean | string;
  /** Reads the stored decision, should the request have been closed already. */
  load?: () => Promise<RunSettled | undefined>;
  /** Resolves with the stored decision when the reply found the request closed. */
  onReply?: (
    reply: RunApprovalReply,
    message?: string,
    remember?: true,
    edit?: { arguments: string },
  ) => Promise<unknown>;
}) {
  const t = useTranslations("RunOutcome");
  const [sending, setSending] = useState<RunApprovalReply | "change" | null>(
    null,
  );
  const [feedback, setFeedback] = useState("");
  const [remember, setRemember] = useState(false);
  const [changing, setChanging] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [editedArguments, setEditedArguments] = useState(args);
  const [instruction, setInstruction] = useState("");
  const [error, setError] = useState<string | null>(null);
  const hasWildcard = resources.some((resource) => /[?*]/.test(resource));
  const changed = editedArguments.trim() !== args.trim();
  const { ref: prompt, answered } = useAnswerFocus();
  const [settled, accept] = useSettled(load);

  // Editing replaced the prompt that held focus. Never take focus from anything else.
  useEffect(() => {
    const active = document.activeElement;
    if (
      edited &&
      (active === document.body ||
        active === prompt.current?.closest("[data-run-focus]"))
    )
      prompt.current?.focus();
  }, [edited, prompt]);

  async function reply(
    value: RunApprovalReply,
    options: { edit?: boolean; instruction?: string } = {},
  ) {
    if (!onReply) return;
    answered();
    setSending(options.edit || options.instruction ? "change" : value);
    setError(null);
    let edit: { arguments: string } | undefined;
    if (options.edit && changed) {
      try {
        JSON.parse(editedArguments);
      } catch {
        setError(t("approval.invalidArguments"));
        setSending(null);
        return;
      }
      edit = { arguments: editedArguments };
    }
    const message =
      value === "reject"
        ? (options.instruction ?? feedback).trim()
        : (options.instruction ?? "").trim();
    await onReply(
      value,
      message || undefined,
      value === "always" && remember && !hasWildcard && !changed
        ? true
        : undefined,
      edit,
    ).then(accept, (cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSending(null);
    });
  }

  async function sendChange() {
    if (changed) {
      await reply("once", { edit: true });
      return;
    }
    if (!instruction.trim()) {
      setError(t("approval.changeNeeded"));
      return;
    }
    await reply("reject", { instruction });
  }

  return (
    <Paper
      p="md"
      bg="var(--mantine-color-orange-light)"
      withBorder={false}
      ref={prompt}
      tabIndex={-1}
      data-run-prompt
      role="group"
      aria-label={t("approval.title")}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {t("approval.title")} · {agentName}
        </Text>
        {fromApp !== false && (
          <Text size="sm" fw={600}>
            {typeof fromApp === "string"
              ? t("approval.requestedByAppFrom", { toolbox: fromApp })
              : t("approval.requestedByApp")}
          </Text>
        )}
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {t("approval.prompt", {
            tool,
            resources: resources.join(", ") || t("approval.noResources"),
          })}
        </Text>
        {edited && <Text size="sm">{t("approval.edited")}</Text>}
        {simple ? (
          decisionValues(args, resources).map((value, index) => (
            <Text
              key={index}
              size="sm"
              style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}
            >
              {value}
            </Text>
          ))
        ) : (
          <Stack gap={4}>
            <Text size="xs" fw={500}>
              {t("arguments")}
            </Text>
            {args.trim() !== "{}" && (
              <Code
                block
                mah="9rem"
                tabIndex={0}
                aria-label={t("arguments")}
                style={{ overflow: "auto" }}
              >
                {prettyJson(args)}
              </Code>
            )}
          </Stack>
        )}
        {onReply && args.includes("***") && (
          <Text size="xs">{t("approval.hiddenValue")}</Text>
        )}
        {settled && <RunSettledNotice settled={settled} />}
        {onReply && !settled && (
          <>
            <Group gap="sm">
              <Button
                variant="default"
                size="xs"
                leftSection={<IconCheck size={14} aria-hidden />}
                loading={sending === "once"}
                disabled={sending !== null && sending !== "once"}
                onClick={() => void reply("once")}
              >
                {t("approval.approve")}
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconX size={14} aria-hidden />}
                loading={sending === "reject"}
                disabled={sending !== null && sending !== "reject"}
                onClick={() => setRejecting(true)}
              >
                {t("approval.reject")}
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconPencil size={14} aria-hidden />}
                disabled={sending !== null}
                onClick={() => setChanging(true)}
              >
                {t("approval.change")}
              </Button>
            </Group>
            {rejecting && (
              <Stack gap="xs">
                <TextInput
                  size="xs"
                  aria-label={t("approval.feedbackLabel")}
                  placeholder={t("approval.feedbackPlaceholder")}
                  maxLength={2000}
                  value={feedback}
                  onChange={(event) => setFeedback(event.currentTarget.value)}
                  disabled={sending !== null}
                />
                <Button
                  size="xs"
                  variant="default"
                  loading={sending === "reject"}
                  disabled={sending !== null && sending !== "reject"}
                  onClick={() => void reply("reject")}
                >
                  {t("approval.sendReject")}
                </Button>
              </Stack>
            )}
            {changing && (
              <Stack gap="xs">
                <Textarea
                  size="xs"
                  aria-label={t("approval.editArguments")}
                  autosize
                  minRows={3}
                  maxRows={10}
                  value={editedArguments}
                  onChange={(event) =>
                    setEditedArguments(event.currentTarget.value)
                  }
                  disabled={sending !== null}
                />
                <TextInput
                  size="xs"
                  aria-label={t("approval.instruction")}
                  placeholder={t("approval.instructionPlaceholder")}
                  maxLength={2000}
                  value={instruction}
                  onChange={(event) =>
                    setInstruction(event.currentTarget.value)
                  }
                  disabled={sending !== null}
                />
                {changed && <Text size="xs">{t("approval.editNote")}</Text>}
                <Button
                  size="xs"
                  variant="default"
                  loading={sending === "change"}
                  disabled={sending !== null && sending !== "change"}
                  onClick={() => void sendChange()}
                >
                  {changed ? t("approval.checkEdit") : t("approval.sendChange")}
                </Button>
              </Stack>
            )}
            {!simple && (
              <details>
                <summary>{t("approval.options")}</summary>
                <Stack gap="sm" mt="xs">
                  <Text size="xs">{t("approval.scope")}</Text>
                  {resources.length === 0 && (
                    <Text size="xs">{t("approval.savedToolScope")}</Text>
                  )}
                  {hasWildcard && (
                    <Text size="xs">{t("approval.savedPatternScope")}</Text>
                  )}
                  <Checkbox
                    size="xs"
                    label={t("approval.savedScope", { agent: agentName })}
                    checked={remember}
                    onChange={(event) =>
                      setRemember(event.currentTarget.checked)
                    }
                    disabled={sending !== null || hasWildcard || changed}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconChecks size={14} aria-hidden />}
                    loading={sending === "always"}
                    disabled={
                      changed || (sending !== null && sending !== "always")
                    }
                    onClick={() => void reply("always")}
                  >
                    {t("approval.approveAlways")}
                  </Button>
                </Stack>
              </details>
            )}
          </>
        )}
        {error && (
          <Text size="xs" c="red" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** Values the person has to see to decide, without repeating a resource already named in the prompt. */
function decisionValues(args: string, resources: readonly string[]) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(args);
  } catch {
    const text = args.trim();
    return text && text !== "{}" ? [text] : [];
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    const text = args.trim();
    return text && text !== "{}" ? [text] : [];
  }
  const named = new Set(resources);
  const seen = new Set<string>();
  return Object.values(parsed).flatMap((value) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (!text || named.has(text) || seen.has(text)) return [];
    seen.add(text);
    return [text];
  });
}
