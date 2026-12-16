"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Box,
  Button,
  Drawer,
  Group,
  Modal,
  Stack,
  Text,
  Title,
  VisuallyHidden,
} from "@mantine/core";
import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import {
  IconArrowLeft,
  IconLayoutSidebar,
  IconLayoutSidebarLeftCollapse,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { errorMessage } from "../lib/format";
import { pendingApprovals } from "../lib/run-state";
import { useAgentRuns } from "../lib/use-agent-runs";
import { useChatDraft } from "../lib/use-chat-draft";
import { ConversationHistory } from "./conversation-history";
import { MasterSearch } from "./master-search";
import { ChatThread, delegatedRuns } from "./chat-thread";
import { IconAction } from "./icon-action";
import type { RunStop } from "./run-actions";
import { RunDetails } from "./run-details";
import { SavedApprovals } from "./saved-approvals";
import { TaskComposer } from "./task-composer";
import classes from "./workspace.module.css";

type Overlay = "history" | "search" | "settings" | "permissions" | null;
type StopAttempt = { resumedAtSeq: number; error?: string };

export function AgentConsole({ settings }: { settings: ReactNode }) {
  const t = useTranslations("Agent");
  const shell = useTranslations("Shell");
  const app = useTranslations("App");
  const search = useSearchParams();
  const history = search.get("view") === "runs";
  const sessionID = history ? null : search.get("chat");
  const state = useAgentRuns(sessionID, history);
  const [chosen, setChosen] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [stopAttempts, setStopAttempts] = useState(
    new Map<string, StopAttempt>(),
  );
  const stopRequests = useRef(new Map<string, StopAttempt>());
  const [activity, setActivity] = useState<{
    key: string;
    ids: string[];
    error?: string;
  } | null>(null);
  const [collapsed, setCollapsed] = useLocalStorage({
    key: "chat-nav-collapsed",
    defaultValue: false,
  });
  const wide = useMediaQuery("(min-width: 75em)");
  const desktop = useMediaQuery("(min-width: 48em)");

  const pinnedAgents = state.pinnedAgentIDs;
  const key = history ? "runs" : (sessionID ?? "new");
  const session = state.session;
  const agent =
    state.agents.find((item) => item.id === chosen) ?? state.agents[0];
  const startingChat = !history && sessionID === null;
  const title = history ? t("runHistory") : (session?.title ?? t("newChat"));
  const byID = new Map(state.runs.map((run) => [run.runID, run]));
  const turns = state.runs
    .filter((run) =>
      history
        ? !run.parentRunID && !run.sessionID
        : sessionID !== null && run.sessionID === sessionID,
    )
    .sort((a, b) => a.runID.localeCompare(b.runID));
  const approvalSessions = new Set<string>();
  for (const run of state.runs) {
    if (
      run.sessionID &&
      (pendingApprovals(run) || delegatedRuns(run, byID).some(pendingApprovals))
    ) {
      approvalSessions.add(run.sessionID);
    }
  }
  const activeRun = turns.findLast((run) => run.status === "running");
  const busy = !!activeRun;
  const recentAgentIDs = state.recentAgentIDs;
  // A chat with no messages yet puts the composer mid-page.
  const home =
    !history &&
    turns.length === 0 &&
    !state.conversationLoading &&
    !state.conversationError &&
    (startingChat || !!session);
  const activityIDs = activity?.key === key ? activity.ids : [];
  const inspected = byID.get(activityIDs.at(-1) ?? "");

  function navigate(href: string) {
    setOverlay(null);
    setActivity(null);
    const url = new URL(href, window.location.href);
    if (url.href !== window.location.href) {
      noteNavigation();
      window.history.pushState(null, "", url);
    }
  }

  function chooseAgent(id: string) {
    setChosen(id);
    navigate("/");
  }

  function toggleAgentPin(id: string) {
    const next = pinnedAgents.includes(id)
      ? pinnedAgents.filter((item) => item !== id)
      : [id, ...pinnedAgents];
    void state.updatePreferences({ pinnedAgentIDs: next });
  }

  const {
    draft,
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
    key,
    sessionID,
    agent: startingChat ? agent : undefined,
    busy,
    state,
    navigate,
  });

  function stopControls(runID: string, showError: boolean): RunStop {
    const resumedAtSeq = byID.get(runID)?.resumedAtSeq ?? 0;
    const attempt = stopAttempts.get(runID);
    const current =
      attempt?.resumedAtSeq === resumedAtSeq ? attempt : undefined;
    return {
      stopping: !!current && current.error === undefined,
      error: showError ? (current?.error ?? null) : null,
      onStop: () => void stop(runID, resumedAtSeq),
    };
  }

  async function stop(runID: string, resumedAtSeq: number) {
    if (stopRequests.current.get(runID)?.resumedAtSeq === resumedAtSeq) return;
    const attempt = { resumedAtSeq };
    stopRequests.current.set(runID, attempt);
    setStopAttempts((current) => new Map(current).set(runID, attempt));
    // Acknowledgment is not completion. A recovery event opens Stop for the new execution.
    await state.cancel(runID).catch((cause: unknown) => {
      if (stopRequests.current.get(runID) !== attempt) return;
      stopRequests.current.delete(runID);
      setStopAttempts((current) =>
        new Map(current).set(runID, {
          resumedAtSeq,
          error: errorMessage(cause),
        }),
      );
    });
  }

  async function openChild(runID: string) {
    if (!activity || activity.ids.includes(runID)) return;
    try {
      await state.open(runID);
      setActivity((current) =>
        current === activity ? { key, ids: [...current.ids, runID] } : current,
      );
    } catch (cause) {
      setActivity((current) =>
        current === activity
          ? { ...current, error: errorMessage(cause) }
          : current,
      );
    }
  }

  const navigation = (
    <ConversationHistory
      agents={state.agents}
      selectedAgentID={startingChat ? agent?.id : undefined}
      agentSelectionLocked={sendingKey !== null}
      pinnedAgents={pinnedAgents}
      onChooseAgent={chooseAgent}
      onToggleAgentPin={toggleAgentPin}
      sessions={state.sessions}
      sessionsTotal={state.sessionsTotal}
      sessionCounts={state.sessionCounts}
      sessionFilter={state.sessionFilter}
      showArchived={state.showArchived}
      sessionID={sessionID}
      history={history}
      approvalSessions={approvalSessions}
      onNavigate={navigate}
      onSettings={() => setOverlay("settings")}
      onPermissions={() => setOverlay("permissions")}
      onFilterChange={state.setSessionFilter}
      onShowArchivedChange={state.setShowArchived}
      onLoadMore={state.loadMoreSessions}
      onUpdateSession={async (id, input) => {
        await state.updateSession(id, input);
        if (input.archived || input.title)
          window.history.replaceState(null, "", window.location.href);
      }}
      onDeleteSession={async (id) => {
        await state.deleteSession(id);
        if (id === sessionID) navigate("/");
      }}
    />
  );
  const activityContent = inspected && (
    <Stack gap="sm">
      {activityIDs.length > 1 && (
        <Group gap="xs" wrap="nowrap">
          <IconAction
            label={t("parentActivity")}
            onClick={() => setActivity({ key, ids: activityIDs.slice(0, -1) })}
          >
            <IconArrowLeft size={16} aria-hidden />
          </IconAction>
          <Text size="sm" fw={600} truncate>
            {inspected.agent}
          </Text>
        </Group>
      )}
      {activity?.error && <Alert color="red">{activity.error}</Alert>}
      <RunDetails
        key={inspected.runID}
        run={inspected}
        onOpen={openChild}
        onRetryArtifacts={() => state.refreshArtifacts(inspected.runID)}
      />
    </Stack>
  );

  return (
    <Box
      className={`${classes.workspace} ${collapsed ? "" : classes["with-sidebar"]}`}
    >
      <Anchor href="#main-content" size="sm" className={classes["skip-link"]}>
        {app("skipToContent")}
      </Anchor>
      {!collapsed && (
        <Box
          component="aside"
          className={classes.sidebar}
          display={{ base: "none", sm: "flex" }}
        >
          <Group
            className={classes["sidebar-header"]}
            justify="space-between"
            wrap="nowrap"
          >
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              aria-label={t("search")}
              onClick={() => setOverlay("search")}
            >
              <IconSearch size={18} aria-hidden />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              aria-label={shell("collapseNavigation")}
              onClick={() => setCollapsed(true)}
            >
              <IconLayoutSidebarLeftCollapse size={18} aria-hidden />
            </ActionIcon>
          </Group>
          {navigation}
        </Box>
      )}
      <Box
        className={`${classes["workspace-body"]} ${inspected ? classes["with-activity"] : ""}`}
      >
        <Box
          component="main"
          id="main-content"
          tabIndex={-1}
          className={`${classes.chat} ${home ? classes.home : ""}`}
        >
          <Group className={classes["chat-header"]} gap="xs" wrap="nowrap">
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              hiddenFrom="sm"
              aria-label={shell("openNavigation")}
              aria-haspopup="dialog"
              aria-expanded={overlay === "history"}
              onClick={() => setOverlay("history")}
            >
              <IconLayoutSidebar size={18} aria-hidden />
            </ActionIcon>
            {collapsed && (
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                visibleFrom="sm"
                aria-label={shell("expandNavigation")}
                onClick={() => setCollapsed(false)}
              >
                <IconLayoutSidebar size={18} aria-hidden />
              </ActionIcon>
            )}
            {startingChat ? (
              <VisuallyHidden component="h1">{title}</VisuallyHidden>
            ) : (
              <Group gap="xs" wrap="nowrap" miw={0}>
                <Title order={1} size="sm" fw={600} lineClamp={1}>
                  {title}
                </Title>
                {session && (
                  <Text size="xs" c="dimmed" truncate flex="none" maw="40%">
                    {session.agent}
                  </Text>
                )}
              </Group>
            )}
          </Group>

          <ChatThread
            threadKey={key}
            history={history}
            state={state}
            turns={turns}
            session={session}
            byID={byID}
            stopFor={(runID) =>
              stopControls(runID, history || runID !== activeRun?.runID)
            }
            onOpenActivity={(id) => {
              setActivity({ key, ids: [id] });
            }}
          />

          {!history && (
            <Box className={classes.footer}>
              {currentIssue?.kind === "uncertain" && (
                <Alert color="orange" title={t("sendUncertain")} mb="xs">
                  <Text size="sm">
                    {checkError ??
                      (currentIssue.checked
                        ? t("checkSendUnconfirmed")
                        : t(
                            sessionID
                              ? "checkConversationHint"
                              : "checkHistoryHint",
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
                  startingChat && agent
                    ? {
                        agents: state.agents,
                        selected: agent.id,
                        onChange: setChosen,
                        locked: sendingKey !== null,
                        pinnedAgentIDs: pinnedAgents,
                        recentAgentIDs,
                      }
                    : undefined
                }
                draft={draft}
                onDraftChange={setDraft}
                onSubmit={send}
                stop={activeRun && stopControls(activeRun.runID, true)}
                isSending={sendingKey === key}
                disabled={
                  (sendingKey !== null && sendingKey !== key) ||
                  restoring ||
                  state.conversationLoading ||
                  !!state.conversationError ||
                  currentIssue?.kind === "uncertain" ||
                  (!sessionID && !agent)
                }
                error={
                  currentIssue?.kind === "rejected"
                    ? currentIssue.message
                    : null
                }
              />
            </Box>
          )}
        </Box>

        {inspected && wide && (
          <Box
            component="aside"
            className={classes.activity}
            aria-label={t("activityLabel")}
          >
            <Group justify="space-between" mb="sm">
              <Title order={2} size="h5">
                {t("activityLabel")}
              </Title>
              <ActionIcon
                variant="subtle"
                aria-label={t("closeActivity")}
                onClick={() => setActivity(null)}
              >
                <IconX size={16} aria-hidden />
              </ActionIcon>
            </Group>
            {activityContent}
          </Box>
        )}
      </Box>
      <Drawer
        opened={overlay === "history" && !desktop}
        onClose={() => setOverlay(null)}
        title={
          <Group gap="xs" wrap="nowrap">
            <Text fw={600}>{t("historyLabel")}</Text>
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              aria-label={t("search")}
              onClick={() => setOverlay("search")}
            >
              <IconSearch size={18} aria-hidden />
            </ActionIcon>
          </Group>
        }
        closeButtonProps={{ "aria-label": shell("closeNavigation") }}
        styles={{
          content: { display: "flex", flexDirection: "column" },
          body: { display: "flex", flex: 1, minHeight: 0, padding: 0 },
        }}
      >
        {navigation}
      </Drawer>
      <Drawer
        opened={!!inspected && !wide}
        onClose={() => setActivity(null)}
        position="right"
        title={t("activityLabel")}
        closeButtonProps={{ "aria-label": t("closeActivity") }}
      >
        {activityContent}
      </Drawer>
      <Modal
        opened={overlay === "search"}
        onClose={() => setOverlay(null)}
        title={t("search")}
        size="40rem"
        centered
        styles={{ body: { paddingTop: "var(--mantine-spacing-md)" } }}
      >
        {overlay === "search" && (
          <MasterSearch
            search={state.search}
            sessionID={sessionID}
            selectedAgentID={startingChat ? agent?.id : undefined}
            agentSelectionLocked={sendingKey !== null}
            approvalSessions={approvalSessions}
            onNavigate={navigate}
            onChooseAgent={chooseAgent}
          />
        )}
      </Modal>
      <Modal
        opened={overlay === "settings"}
        onClose={() => setOverlay(null)}
        title={shell("settings")}
        size="54rem"
        centered
        fullScreen={!desktop}
        closeButtonProps={{ "aria-label": shell("closeSettings") }}
      >
        {settings}
      </Modal>
      <Modal
        opened={overlay === "permissions"}
        onClose={() => setOverlay(null)}
        title={t("savedApprovals")}
        centered
      >
        {overlay === "permissions" && (
          <SavedApprovals
            rules={state.rules}
            agentName={state.agentName}
            onOpen={state.loadRules}
            onForget={state.forget}
          />
        )}
      </Modal>
    </Box>
  );
}
