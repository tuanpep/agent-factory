"use client";

import { Alert, Box, Button, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { MutableRefObject, ReactNode } from "react";
import { useEffect } from "react";
import type { Agent } from "@xone/contracts/agent";

import { useChatDraft } from "../lib/use-chat-draft";
import type { useAgentRuns } from "../lib/use-agent-runs";
import { AiDisclosure } from "./ai-disclosure";
import type { RunStop } from "./run-actions";
import { AccessRequestForm } from "./access-request-form";
import { TaskComposer } from "./task-composer";
import classes from "./workspace.module.css";

export function ChatFooter({
  visible,
  draftKey,
  sessionID,
  agent,
  requestAgentID,
  requestOpenID,
  busy,
  state,
  navigate,
  agentChoice,
  stop,
  conversationLoading,
  conversationError,
  onSendingKeyChange,
  noteNavigationRef,
  tasks,
}: {
  visible: boolean;
  draftKey: string;
  sessionID: string | null;
  agent: ReturnType<typeof useAgentRuns>["agents"][number] | undefined;
  requestAgentID?: string | null;
  requestOpenID?: string | null;
  busy: boolean;
  state: ReturnType<typeof useAgentRuns>;
  navigate: (href: string) => void;
  agentChoice?: {
    agents: Agent.Summary[];
    selected: string;
    onChange: (id: string) => void;
    pinnedAgentIDs?: string[];
    recentAgentIDs?: string[];
  };
  stop?: RunStop;
  conversationLoading: boolean;
  conversationError: string | null;
  onSendingKeyChange: (sendingKey: string | null) => void;
  noteNavigationRef: MutableRefObject<() => void>;
  tasks?: ReactNode;
}) {
  const t = useTranslations("Agent");
  const {
    draft,
    attachments,
    setAttachments,
    inputs,
    setInputs,
    currentIssue,
    checkError,
    checking,
    sendingKey,
    setDraft,
    send,
    checkSend,
    enableSend,
    noteNavigation,
    restoring,
  } = useChatDraft({
    key: draftKey,
    sessionID,
    agent,
    busy,
    state,
    navigate,
  });

  useEffect(() => {
    noteNavigationRef.current = noteNavigation;
  }, [noteNavigation, noteNavigationRef]);

  useEffect(() => {
    onSendingKeyChange(sendingKey);
  }, [onSendingKeyChange, sendingKey]);

  if (!visible) return null;

  return (
    <Box className={classes.footer}>
      <Stack gap="xs">
        {tasks}
        {currentIssue?.kind === "uncertain" && (
          <Alert color="orange" title={t("sendUncertain")}>
            <Text size="sm">
              {checkError ??
                (currentIssue.checked
                  ? t("checkSendUnconfirmed")
                  : t(
                      sessionID ? "checkConversationHint" : "checkHistoryHint",
                    ))}
            </Text>
            <Button
              variant="subtle"
              size="compact-sm"
              loading={checking}
              onClick={() => void checkSend()}
            >
              {t("checkSend")}
            </Button>
            {currentIssue.checked && (
              <Button
                variant="subtle"
                color="orange"
                size="compact-sm"
                onClick={enableSend}
              >
                {t("enableSend")}
              </Button>
            )}
          </Alert>
        )}
        <TaskComposer
          agentChoice={
            agentChoice
              ? { ...agentChoice, locked: sendingKey !== null }
              : undefined
          }
          draft={draft}
          attachments={attachments}
          runInput={agent?.input}
          inputValues={inputs}
          onDraftChange={setDraft}
          onAttachmentsChange={setAttachments}
          onInputValuesChange={setInputs}
          onSubmit={send}
          stop={stop}
          isSending={sendingKey === draftKey}
          disabled={
            (sendingKey !== null && sendingKey !== draftKey) ||
            restoring ||
            conversationLoading ||
            !!conversationError ||
            currentIssue?.kind === "uncertain" ||
            (!sessionID && !agent)
          }
          error={
            currentIssue?.kind === "rejected"
              ? currentIssue.message === "This agent is unavailable."
                ? t("assistantPaused")
                : currentIssue.message
              : null
          }
        />
        {requestAgentID ? (
          <AccessRequestForm
            agentID={requestAgentID}
            openRequestID={requestOpenID}
          />
        ) : null}
        {!requestAgentID &&
        currentIssue?.kind === "rejected" &&
        currentIssue.message === "You cannot use this agent" &&
        agent ? (
          <AccessRequestForm agentID={agent.id} />
        ) : null}
        <AiDisclosure />
      </Stack>
    </Box>
  );
}
