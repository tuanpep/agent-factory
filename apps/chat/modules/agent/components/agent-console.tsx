"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Box,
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
  IconX,
} from "@tabler/icons-react";
import { DuckMark } from "@xone/ui/components/duck-mark";
import { SettingsDialog } from "@xone/ui/components/settings-dialog";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { accountSettings } from "@/app/_components/account-source";
import { client } from "@/modules/auth/client";
import { ReauthDialog } from "@/modules/auth/reauth-dialog";
import { SecurityDialog } from "@/modules/auth/security-dialog";
import { Suggestions } from "@/modules/suggestions/suggestions";

import { errorMessage, sessionAgentLabel } from "../lib/format";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { useAgentRuns } from "../lib/use-agent-runs";
import { ChatFooter } from "./chat-footer";
import { ChatWorkspaceSwitcher } from "./workspace-switcher";
import { ConversationHistory } from "./conversation-history";
import { LibraryPage } from "./library";
import { MasterSearch } from "./master-search";
import { MemoryPanel } from "./memory-panel";
import { ChatThread, delegatedRuns } from "./chat-thread";
import { IconAction } from "./icon-action";
import type { RunStop } from "./run-actions";
import { RunDetails } from "./run-details";
import { SavedApprovals } from "./saved-approvals";
import { TaskPanel } from "./task-panel";
import classes from "./workspace.module.css";

type Overlay =
  | "history"
  | "search"
  | "settings"
  | "security"
  | "permissions"
  | "memory"
  | null;
type StopAttempt = { resumedAtSeq: number; error?: string };

export function AgentConsole() {
  const t = useTranslations("Agent");
  const shell = useTranslations("Shell");
  const app = useTranslations("App");
  const search = useSearchParams();
  const history = search.get("view") === "runs";
  const library = search.get("view") === "library";
  const sessionID = history || library ? null : search.get("chat");
  const state = useAgentRuns(sessionID, history);
  const [chosen, setChosen] = useState<string | null>(null);
  const [listedOnly, setListedOnly] = useState<{
    id: string;
    openRequestID: string | null;
  } | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [stopAttempts, setStopAttempts] = useState(
    new Map<string, StopAttempt>(),
  );
  const stopRequests = useRef(new Map<string, StopAttempt>());
  const noteNavigationRef = useRef(() => {});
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
  const key = history ? "runs" : library ? "library" : (sessionID ?? "new");
  const session = state.session;
  const wanted = search.get("agent");
  useEffect(() => {
    if (!wanted || state.agents.some((item) => item.id === wanted)) {
      setListedOnly(null);
      return;
    }
    let current = true;
    void client.agent
      .directory()
      .then((cards) => {
        if (!current) return;
        const card = cards.find((item) => item.id === wanted && !item.usable);
        setListedOnly(
          card ? { id: card.id, openRequestID: card.openRequestID } : null,
        );
      })
      .catch(() => {
        if (current) setListedOnly(null);
      });
    return () => {
      current = false;
    };
  }, [wanted, state.agents]);
  const startingChat = !history && !library && sessionID === null;
  const assistant = state.defaultAgent
    ? state.agents.find((item) => item.name === state.defaultAgent)
    : state.agents[0];
  const agent =
    state.agents.find((item) => item.id === chosen) ??
    state.agents.find((item) => item.id === wanted) ??
    assistant ??
    state.agents[0];
  const assistantMissing =
    startingChat && !!state.defaultAgent && !assistant && !state.loading;
  const [assistantSeen, setAssistantSeen] = useLocalStorage({
    key: "chat-assistant-seen",
    defaultValue: false,
  });
  const composerAgent = listedOnly
    ? undefined
    : startingChat
      ? agent
      : (state.agents.find((item) => item.id === session?.agentID) ?? agent);
  const title = library
    ? t("library")
    : history
      ? t("runHistory")
      : (session?.title ?? t("newChat"));
  const byID = new Map(state.runs.map((run) => [run.runID, run]));
  // A branch also shows the turns it was made from.
  const inherited = new Set(session?.branchedFrom?.inheritedRunIDs);
  const turns = state.runs
    .filter((run) =>
      history
        ? !run.parentRunID && !run.sessionID
        : sessionID !== null &&
          (run.sessionID === sessionID || inherited.has(run.runID)),
    )
    .sort((a, b) => a.runID.localeCompare(b.runID));
  const approvalSessions = new Set<string>();
  for (const run of state.runs) {
    if (
      run.sessionID &&
      (RunTimeline.pendingApprovals(run) ||
        RunTimeline.pendingConnections(run) ||
        delegatedRuns(run, byID).some(
          (child) =>
            RunTimeline.pendingApprovals(child) ||
            RunTimeline.pendingConnections(child),
        ))
    ) {
      approvalSessions.add(run.sessionID);
    }
  }
  const activeRun = turns.findLast((run) => run.status === "running");
  const busy = !!activeRun;
  // A branch's inherited turns report the list of the session they were made in.
  const sessionTurns = turns.filter((run) => run.sessionID === sessionID);
  const liveTasks = sessionTurns
    .flatMap((run) => run.tasks ?? [])
    .sort((a, b) => a.revision - b.revision)
    .at(-1);
  const recentAgentIDs = state.recentAgentIDs;
  // A chat with no messages yet puts the composer mid-page.
  const home =
    !history &&
    !library &&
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
      noteNavigationRef.current();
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
      library={library}
      loading={state.loading || state.sessionsLoading}
      approvalSessions={approvalSessions}
      onNavigate={navigate}
      onSearch={() => setOverlay("search")}
      onSettings={() => setOverlay("settings")}
      onSecurity={() => setOverlay("security")}
      onPermissions={() => setOverlay("permissions")}
      onMemory={() => setOverlay("memory")}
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
            <Group gap="xs" wrap="nowrap" miw={0}>
              <DuckMark />
              <Text fw={600} size="sm" truncate>
                {app("name")}
              </Text>
            </Group>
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
          className={`${classes.chat} ${home ? classes.home : ""} ${
            library ? classes.library : ""
          }`}
        >
          <Group className={classes["chat-header"]} gap="xs" wrap="nowrap">
            <ChatWorkspaceSwitcher />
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
                    {sessionAgentLabel(session, (version) =>
                      t("agentVersion", { version }),
                    )}
                  </Text>
                )}
                {session?.branchedFrom && (
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    flex="none"
                    onClick={() =>
                      navigate(`/?chat=${session.branchedFrom!.sessionID}`)
                    }
                  >
                    {t("originalChat")}
                  </Anchor>
                )}
              </Group>
            )}
          </Group>

          {startingChat &&
            assistant &&
            agent?.id === assistant.id &&
            !assistantSeen && (
              <Alert
                color="blue"
                mb="sm"
                withCloseButton
                onClose={() => setAssistantSeen(true)}
              >
                {t("assistantIntro", { name: assistant.name })}
              </Alert>
            )}
          {startingChat && (
            <Suggestions onOpenMemory={() => setOverlay("memory")} />
          )}
          {assistantMissing && (
            <Alert color="yellow" mb="sm">
              {t("assistantMissing")}
            </Alert>
          )}
          {library ? (
            <LibraryPage agents={state.agents} onNavigate={navigate} />
          ) : (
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
              onBranch={async (runID, task) => {
                const id = await state.branch(runID, task);
                navigate(`/?chat=${id}`);
              }}
              onOpenActivity={(id) => {
                setActivity({ key, ids: [id] });
              }}
            />
          )}
          <ChatFooter
            visible={!history && !library}
            draftKey={key}
            sessionID={sessionID}
            agent={composerAgent}
            requestAgentID={listedOnly?.id}
            requestOpenID={listedOnly?.openRequestID}
            busy={busy}
            state={state}
            navigate={navigate}
            agentChoice={
              startingChat && agent
                ? {
                    agents: state.agents,
                    selected: agent.id,
                    onChange: setChosen,
                    pinnedAgentIDs: pinnedAgents,
                    recentAgentIDs,
                  }
                : undefined
            }
            stop={activeRun && stopControls(activeRun.runID, true)}
            conversationLoading={state.conversationLoading}
            conversationError={state.conversationError}
            onSendingKeyChange={setSendingKey}
            noteNavigationRef={noteNavigationRef}
            tasks={
              sessionID && (
                <TaskPanel
                  key={sessionID}
                  sessionID={sessionID}
                  live={liveTasks}
                  refresh={
                    sessionTurns.filter((run) => run.status !== "running")
                      .length
                  }
                />
              )
            }
          />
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
        title={t("historyLabel")}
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
      <MasterSearch
        opened={overlay === "search"}
        onClose={() => setOverlay(null)}
        search={state.search}
        sessionID={sessionID}
        selectedAgentID={startingChat ? agent?.id : undefined}
        agentSelectionLocked={sendingKey !== null}
        approvalSessions={approvalSessions}
        onNavigate={navigate}
        onChooseAgent={chooseAgent}
      />
      <SettingsDialog
        opened={overlay === "settings"}
        onClose={() => setOverlay(null)}
        account={accountSettings}
      />
      <SecurityDialog
        opened={overlay === "security"}
        onClose={() => setOverlay(null)}
      />
      <ReauthDialog />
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
      <Modal
        opened={overlay === "memory"}
        onClose={() => setOverlay(null)}
        title={t("memory")}
        centered
      >
        {overlay === "memory" && <MemoryPanel agents={state.agents} />}
      </Modal>
    </Box>
  );
}
