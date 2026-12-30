"use client";

import {
  Alert,
  Badge,
  Button,
  CloseButton,
  Group,
  Loader,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import { IconPaperclip, IconPlayerStopFilled } from "@tabler/icons-react";
import { ConnectFlow } from "@xone/contracts/connect-flow";
import type { Run } from "@xone/contracts/run";
import { RunConnectionControls } from "@xone/ui/components/run-connection-controls";
import { RunInputForm } from "@xone/ui/components/run-input-form";
import { TaskListView } from "@xone/ui/components/task-list";
import { useTaskList } from "@xone/ui/components/use-task-list";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { FormSection } from "@/app/_components/form-section";
import { RunContext } from "@/app/_components/run-context";
import { RunOutcome, type RunActions } from "@/app/_components/run-outcome";
import { client } from "@/app/_lib/client";
import { useRunEvents } from "@/app/_lib/use-run-events";
import classes from "./agent-editor.module.css";
import type { DraftSession } from "./use-draft-session";

const loadTasks = async (sessionID: string) => client.session.tasks(sessionID);

/** A test conversation with the saved draft, which changes nothing in production. */
export function AgentTestPanel({
  session,
  side = false,
  blocker,
  onReload,
}: {
  session: DraftSession;
  side?: boolean;
  /** Why the saved draft cannot be tested, if it cannot. */
  blocker?: () => string | undefined;
  /** Loads the saved draft into the editor. */
  onReload?: () => void;
}) {
  const t = useTranslations("Agents.test");
  const composer = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { checkRevision, revision } = session;
  const tasks = useTaskList({
    sessionID: session.sessionID,
    load: loadTasks,
    live: session.tasks,
    // A new run or the end of one is when the stored list may have moved.
    refresh: `${session.latest?.id}:${session.running}`,
  });
  const [blocked, setBlocked] = useState<{
    revision?: number;
    reason: string;
  }>();
  const reason = blocked?.revision === revision ? blocked?.reason : undefined;

  function send() {
    const found = session.running ? undefined : blocker?.();
    setBlocked(found ? { revision, reason: found } : undefined);
    if (found) return;
    composer.current?.focus();
    void session.send();
  }

  // Another tab can save while this one waits.
  useEffect(() => {
    void checkRevision();
    const check = () => void checkRevision();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [checkRevision, revision]);

  const actions: RunActions = {
    reply: session.reply,
    answer: session.answer,
    connect: (request) => (
      <RunConnectionControls
        key={request.id}
        onConnect={async () => ({
          url: await ConnectFlow.startOAuth(request),
        })}
        onSave={(value) => ConnectFlow.saveSecret(request, value)}
        isUnsupported={ConnectFlow.isOAuthUnsupported}
      />
    ),
  };
  const followUp = session.runs.length > 0;

  return (
    <FormSection
      id="test"
      title={t("title")}
      description={t("description")}
      surface={!side}
    >
      <Stack
        gap="sm"
        className={side ? classes["test-body"] : undefined}
        // The panel sits in the editor's form: Enter here must not save the agent.
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement)
            event.preventDefault();
        }}
      >
        <Group gap="sm" justify="space-between">
          {revision !== undefined && (
            <Badge variant="light">{t("revision", { revision })}</Badge>
          )}
          {session.started &&
            !session.sessionBehind &&
            !session.editorBehind && (
              <Button
                type="button"
                variant="subtle"
                size="compact-xs"
                disabled={session.running || session.sending}
                onClick={session.reset}
              >
                {t("newSession")}
              </Button>
            )}
        </Group>

        {session.editorBehind && (
          <Notice title={t("changedTitle")}>
            <Text size="sm">
              {t("changedHint", {
                current: session.newest,
                revision: session.editorRevision ?? 0,
              })}
            </Text>
            {onReload && (
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                onClick={onReload}
              >
                {t("reload")}
              </Button>
            )}
          </Notice>
        )}
        {session.sessionBehind && (
          <Notice title={t("behindTitle")}>
            <Text size="sm">
              {t("behindHint", { revision: session.editorRevision ?? 0 })}
            </Text>
            <Button
              type="button"
              variant="default"
              size="xs"
              w="fit-content"
              disabled={session.running || session.sending}
              onClick={session.reset}
            >
              {t("newSession")}
            </Button>
          </Notice>
        )}

        {session.restoring && (
          <Group gap="xs" role="status">
            <Loader size="xs" />
            <Text size="sm">{t("restoring")}</Text>
          </Group>
        )}
        {session.restoreFailed && (
          <Group gap="sm">
            <Button size="xs" variant="default" onClick={session.retryRestore}>
              {t("retry")}
            </Button>
            <Button size="xs" variant="subtle" onClick={session.reset}>
              {t("newSession")}
            </Button>
          </Group>
        )}

        {session.runs.map((run) =>
          run.id === session.latest?.id ? (
            <Turn key={run.id} run={run}>
              {session.streamError !== undefined && (
                <Alert color="red" title={t("failed")} role="alert">
                  <Text size="sm">{session.streamError}</Text>
                  <Button
                    variant="subtle"
                    size="compact-xs"
                    onClick={session.retryStream}
                  >
                    {t("retry")}
                  </Button>
                </Alert>
              )}
              <RunOutcome
                run={run}
                events={session.events}
                reconnecting={session.reconnecting}
                actions={actions}
              />
              <RunContext events={session.events} />
              {session.queued
                .filter((message) => message.runID === run.id)
                .map((message, index) => (
                  <Text
                    key={index}
                    size="sm"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    <Text span c="dimmed">
                      {t("queued")}:{" "}
                    </Text>
                    {message.text}
                  </Text>
                ))}
            </Turn>
          ) : (
            <Turn key={run.id} run={run}>
              <Earlier run={run} />
            </Turn>
          ),
        )}

        {tasks.failed && !tasks.list && (
          <Group gap="xs" role="status">
            <Text size="sm">{t("tasksUnread")}</Text>
            <Button size="compact-xs" variant="subtle" onClick={tasks.retry}>
              {t("retry")}
            </Button>
          </Group>
        )}
        {tasks.list &&
          (tasks.list.objective || tasks.list.items.length > 0) && (
            <Stack
              component="section"
              gap="xs"
              aria-label={t("tasks")}
              style={{ maxHeight: "30vh", overflowY: "auto" }}
            >
              <Text size="xs" fw={600} c="dimmed">
                {t("tasks")}
              </Text>
              <TaskListView list={tasks.list} />
            </Stack>
          )}

        <Stack gap="sm" className={classes.composer}>
          {!session.running && session.hasForm && (
            <RunInputForm
              fields={session.fields}
              values={session.inputs}
              onChange={session.setInputs}
              disabled={session.sending}
            />
          )}
          <Textarea
            ref={composer}
            label={followUp ? t("followUp") : t("task")}
            placeholder={
              session.running ? t("queuePlaceholder") : t("taskPlaceholder")
            }
            value={session.task}
            onChange={(event) => session.setTask(event.currentTarget.value)}
            autosize
            minRows={3}
            maxLength={session.running ? 4000 : 2000}
            readOnly={session.sending}
          />
          {session.files.map((file) => (
            <Group key={file.key} gap="xs" wrap="wrap">
              <IconPaperclip size={14} aria-hidden />
              <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                {file.name}
              </Text>
              {file.status === "uploading" && (
                <Loader size="xs" aria-label={t("uploading")} />
              )}
              {file.status === "failed" && (
                <>
                  <Text size="xs" c="red" role="alert">
                    {t("uploadFailed", { reason: file.error ?? "" })}
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="default"
                    aria-label={t("retryUpload", { name: file.name })}
                    onClick={() => session.retryUpload(file.key)}
                  >
                    {t("retry")}
                  </Button>
                </>
              )}
              <CloseButton
                size="sm"
                aria-label={t("removeFile", { name: file.name })}
                disabled={session.sending}
                onClick={() => session.removeFile(file.key)}
              />
            </Group>
          ))}
          {session.dirty && !session.running && (
            <Text size="sm" role="status">
              {t("unsaved")}
            </Text>
          )}
          {session.savedUnread && (
            <Group gap="xs">
              <Text size="sm" c="red" role="alert">
                {t("draftUnread")}
              </Text>
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={() => void checkRevision()}
              >
                {t("retry")}
              </Button>
            </Group>
          )}
          {(reason ?? session.error) && (
            <Alert color="red" title={t("failed")} role="alert">
              <Text size="sm">{reason ?? session.error}</Text>
            </Alert>
          )}
          <Group gap="sm">
            <Button
              type="button"
              variant="filled"
              loading={session.sending}
              disabled={!session.canSend}
              onClick={send}
            >
              {session.running ? t("queue") : followUp ? t("send") : t("run")}
            </Button>
            {!session.running && (
              <>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  aria-label={t("addFiles")}
                  accept={session.accept?.join(",") || undefined}
                  onChange={(event) => {
                    session.addFiles(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
                <Button
                  type="button"
                  variant="default"
                  leftSection={<IconPaperclip size={16} aria-hidden />}
                  disabled={
                    session.sending ||
                    session.restoring ||
                    session.dirty ||
                    session.editorBehind ||
                    session.sessionBehind
                  }
                  onClick={() => picker.current?.click()}
                >
                  {t("addFiles")}
                </Button>
              </>
            )}
            {session.running && (
              <Button
                type="button"
                variant="default"
                leftSection={<IconPlayerStopFilled size={16} aria-hidden />}
                loading={session.stopping}
                onClick={() => {
                  composer.current?.focus();
                  void session.cancel();
                }}
              >
                {t("cancel")}
              </Button>
            )}
          </Group>
        </Stack>
      </Stack>
    </FormSection>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Alert color="orange" title={title} role="alert">
      <Stack gap="xs">{children}</Stack>
    </Alert>
  );
}

/** One run of the session: what was asked, at which revision, and what came of it. */
function Turn({ run, children }: { run: Run.Info; children: ReactNode }) {
  const t = useTranslations("Agents.test");
  const target = run.snapshot?.target;
  return (
    <Stack gap="xs">
      <Group gap="xs" justify="space-between" wrap="nowrap" align="start">
        <Text
          size="sm"
          fw={600}
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {run.task}
        </Text>
        {target?.kind === "draft" && (
          <Text size="xs" c="dimmed" style={{ flex: "none" }}>
            {t("revision", { revision: target.revision })}
          </Text>
        )}
      </Group>
      {children}
    </Stack>
  );
}

function Earlier({ run }: { run: Run.Info }) {
  const { events, reconnecting } = useRunEvents(
    run.id,
    run.status === "running",
  );
  return (
    <>
      <RunOutcome run={run} events={events} reconnecting={reconnecting} />
      <RunContext events={events} />
    </>
  );
}
