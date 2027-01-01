"use client";

import { AgUi } from "@xone/contracts/ag-ui";
import { Client } from "@xone/contracts/client";
import type { Agent } from "@xone/contracts/agent";
import { client } from "@/modules/auth/client";
import type { Event } from "@xone/contracts/event";
import type { Permission } from "@xone/contracts/permission";
import type { Preferences } from "@xone/contracts/preferences";
import type { Run } from "@xone/contracts/run";
import { RunTimeline } from "@xone/contracts/run-timeline";
import type { Search } from "@xone/contracts/search";
import type { Session } from "@xone/contracts/session";
import { useCallback, useEffect, useRef, useState } from "react";

import { errorMessage } from "./format";
import {
  emptySessionFilter,
  hasActiveFilters,
  SESSION_PAGE_SIZE,
  sessionListQuery,
  type SessionFilter,
} from "./session-filter";
import { SEARCH_DEBOUNCE_MS } from "./use-debounced-value";
import { fromInfo, type RunView } from "./run-state";

const RETRY_MS = 1000;
/** What run history lists. */
const standalone = { topLevel: "true", sessionless: "true" } as const;
/** Delay after a run ends to pick up the title its concurrent model call may still be writing. */
const TITLE_REFRESH_MS = 1500;

export class SendUncertainError extends Error {
  readonly name = "SendUncertainError";
}

export function useAgentRuns(sessionID: string | null, history: boolean) {
  const [runs, setRuns] = useState<RunView[]>([]);
  const [allAgents, setAllAgents] = useState<Agent.Summary[]>([]);
  const [sessions, setSessions] = useState<Session.Info[]>([]);
  const [sessionsTotal, setSessionsTotal] = useState(0);
  const [sessionCounts, setSessionCounts] = useState({
    active: 0,
    archived: 0,
  });
  const [sessionFilter, setSessionFilterState] =
    useState<SessionFilter>(emptySessionFilter);
  const [showArchived, setShowArchivedState] = useState(false);
  const [recentAgentIDs, setRecentAgentIDs] = useState<string[]>([]);
  const [currentSession, setCurrentSession] = useState<Session.Info | null>(
    null,
  );
  const [rules, setRules] = useState<Permission.SavedRule[]>([]);
  const [preferences, setPreferences] = useState<Preferences.Detail>({
    pinnedAgentIDs: [],
    revision: 0,
  });
  const [defaultAgent, setDefaultAgent] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [conversation, setConversation] = useState<{
    id: string;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [reconnecting, setReconnecting] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const following = useRef(new Map<string, AbortController>());
  const artifactRequests = useRef(
    new Map<string, { controller: AbortController; dirty: boolean }>(),
  );
  const seq = useRef(new Map<string, number>());
  const finishedRuns = useRef(new Set<string>());
  const discovering = useRef(new Set<string>());
  const mounted = useRef(false);
  const workspaceVersion = useRef(0);
  const sessionListVersion = useRef(0);
  const sessionBase = useRef({ filter: emptySessionFilter, archived: false });
  const sessionFilterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const titleRefreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const sessionsLoaded = useRef(0);
  const loadingMore = useRef(false);
  const conversationVersion = useRef(0);
  const preferenceVersion = useRef(0);
  const discover = useRef<(id: string) => void>(() => undefined);

  const refreshArtifacts = useCallback(async (runID: string) => {
    if (!mounted.current) return;
    const requests = artifactRequests.current;
    const active = requests.get(runID);
    if (active) {
      active.dirty = true;
      return;
    }
    const request = { controller: new AbortController(), dirty: false };
    const signal = request.controller.signal;
    requests.set(runID, request);
    try {
      do {
        request.dirty = false;
        const artifacts = await client.run
          .artifacts(
            runID,
            AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          )
          .catch(() => undefined);
        if (signal.aborted || !mounted.current) return;
        setRuns((current) =>
          current.map((run) => {
            if (run.runID !== runID) return run;
            return artifacts
              ? { ...run, artifacts, artifactListFailed: false }
              : { ...run, artifactListFailed: true };
          }),
        );
      } while (request.dirty);
    } finally {
      if (requests.get(runID) === request) requests.delete(runID);
    }
  }, []);

  const markReconnecting = useCallback((id: string, value: boolean) => {
    if (!mounted.current) return;
    setReconnecting((current) => {
      if (current.has(id) === value) return current;
      const next = new Set(current);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const reportSessionError = useCallback((cause: unknown) => {
    if (mounted.current) setError(errorMessage(cause));
  }, []);

  const cancelSessionFilterTimer = useCallback(() => {
    if (sessionFilterTimer.current === undefined) return;
    clearTimeout(sessionFilterTimer.current);
    sessionFilterTimer.current = undefined;
  }, []);

  const cancelTitleRefreshTimer = useCallback(() => {
    if (titleRefreshTimer.current === undefined) return;
    clearTimeout(titleRefreshTimer.current);
    titleRefreshTimer.current = undefined;
  }, []);

  const loadSessionPage = useCallback(
    async (options: {
      filter: SessionFilter;
      archived: boolean;
      offset: number;
      limit: number;
      append: boolean;
    }) => {
      const query = sessionListQuery(
        options.filter,
        options.archived,
        options.offset,
        options.limit,
      );
      const version = options.append
        ? sessionListVersion.current
        : ++sessionListVersion.current;
      try {
        const page = await client.session.list(query);
        if (mounted.current && version === sessionListVersion.current) {
          setSessions((current) => {
            const next = options.append
              ? [
                  ...current,
                  ...page.items.filter(
                    (item) =>
                      !current.some((existing) => existing.id === item.id),
                  ),
                ]
              : page.items;
            sessionsLoaded.current = next.length;
            return next;
          });
          setSessionsTotal(page.total);
          setSessionCounts(page.counts);
          setCurrentSession((current) => {
            if (!current) return current;
            const match = page.items.find((item) => item.id === current.id);
            return match && match.title !== current.title
              ? { ...current, title: match.title }
              : current;
          });
          if (
            !options.append &&
            !options.archived &&
            !hasActiveFilters(options.filter)
          ) {
            setRecentAgentIDs(
              page.items
                .filter((item) => !item.archived)
                .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .map((item) => item.agentID)
                .filter((id, index, ids) => ids.indexOf(id) === index),
            );
          }
        }
        return page;
      } finally {
        if (
          mounted.current &&
          !options.append &&
          version === sessionListVersion.current
        )
          setSessionsLoading(false);
      }
    },
    [],
  );

  const refreshSessions = useCallback(async () => {
    cancelSessionFilterTimer();
    const base = sessionBase.current;
    const limit = Math.min(
      100,
      Math.max(SESSION_PAGE_SIZE, sessionsLoaded.current),
    );
    return loadSessionPage({
      filter: base.filter,
      archived: base.archived,
      offset: 0,
      limit,
      append: false,
    });
  }, [cancelSessionFilterTimer, loadSessionPage]);

  const refreshSessionTitle = useCallback(() => {
    cancelTitleRefreshTimer();
    titleRefreshTimer.current = setTimeout(() => {
      titleRefreshTimer.current = undefined;
      if (mounted.current) void refreshSessions().catch(() => undefined);
    }, TITLE_REFRESH_MS);
  }, [cancelTitleRefreshTimer, refreshSessions]);

  const setSessionFilter = useCallback(
    (filter: SessionFilter) => {
      setSessionFilterState(filter);
      sessionBase.current = { ...sessionBase.current, filter };
      cancelSessionFilterTimer();
      sessionFilterTimer.current = setTimeout(() => {
        sessionFilterTimer.current = undefined;
        const base = sessionBase.current;
        void loadSessionPage({
          filter: base.filter,
          archived: base.archived,
          offset: 0,
          limit: SESSION_PAGE_SIZE,
          append: false,
        }).catch(reportSessionError);
      }, SEARCH_DEBOUNCE_MS);
    },
    [cancelSessionFilterTimer, loadSessionPage, reportSessionError],
  );

  const setShowArchived = useCallback(
    (archived: boolean) => {
      setShowArchivedState(archived);
      sessionBase.current = { ...sessionBase.current, archived };
      cancelSessionFilterTimer();
      void loadSessionPage({
        filter: sessionBase.current.filter,
        archived,
        offset: 0,
        limit: SESSION_PAGE_SIZE,
        append: false,
      }).catch(reportSessionError);
    },
    [cancelSessionFilterTimer, loadSessionPage, reportSessionError],
  );

  const loadMoreSessions = useCallback(async () => {
    if (loadingMore.current) return;
    loadingMore.current = true;
    const base = sessionBase.current;
    try {
      await loadSessionPage({
        filter: base.filter,
        archived: base.archived,
        offset: sessionsLoaded.current,
        limit: SESSION_PAGE_SIZE,
        append: true,
      });
    } catch (cause) {
      reportSessionError(cause);
    } finally {
      loadingMore.current = false;
    }
  }, [loadSessionPage, reportSessionError]);

  const updateSession = useCallback(
    async (id: string, input: Session.UpdateInput) => {
      const updated = await client.session.update(id, input);
      if (mounted.current) {
        setCurrentSession((current) =>
          current?.id === id ? updated : current,
        );
        setSessions((current) =>
          current.map((item) => (item.id === id ? updated : item)),
        );
      }
      await refreshSessions().catch(() => undefined);
      return updated;
    },
    [refreshSessions],
  );
  const deleteSession = useCallback(
    async (id: string) => {
      await client.session.remove(id);
      if (mounted.current) {
        setCurrentSession((current) => (current?.id === id ? null : current));
        setSessions((current) => current.filter((item) => item.id !== id));
      }
      await refreshSessions().catch(() => undefined);
    },
    [refreshSessions],
  );
  const updatePreferences = useCallback(
    async (input: Omit<Preferences.UpdateInput, "revision">) => {
      const version = ++preferenceVersion.current;
      const previous = preferences.pinnedAgentIDs;
      if (input.pinnedAgentIDs)
        setPreferences((current) => ({
          ...current,
          pinnedAgentIDs: input.pinnedAgentIDs ?? current.pinnedAgentIDs,
        }));
      try {
        const updated = await client.settings.updatePreferences({
          ...input,
          revision: preferences.revision,
        });
        if (mounted.current && version === preferenceVersion.current)
          setPreferences(updated);
      } catch (cause) {
        if (!mounted.current || version !== preferenceVersion.current) return;
        setPreferences((current) => ({
          ...current,
          pinnedAgentIDs: previous,
        }));
        setError(errorMessage(cause));
      }
    },
    [preferences.pinnedAgentIDs, preferences.revision],
  );

  const follow = useCallback(
    async (runID: string) => {
      if (
        !mounted.current ||
        following.current.has(runID) ||
        finishedRuns.current.has(runID)
      )
        return;
      const controller = new AbortController();
      following.current.set(runID, controller);
      let frame: number | undefined;
      let pending: Event.Ephemeral[] = [];
      // A stored event drains earlier text in the same update, never after it.
      function flush(event?: Event.Info) {
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = undefined;
        const batch = pending;
        pending = [];
        if (controller.signal.aborted) return;
        setRuns((current) =>
          current.map((run) => {
            if (run.runID !== runID) return run;
            const streamed = batch.reduce<RunView>(RunTimeline.apply, run);
            return event ? RunTimeline.apply(streamed, event) : streamed;
          }),
        );
      }
      controller.signal.addEventListener(
        "abort",
        () => {
          if (frame !== undefined) cancelAnimationFrame(frame);
          pending = [];
        },
        { once: true },
      );
      let finished = false;
      while (!finished && !controller.signal.aborted) {
        let received = false;
        await client.run
          .agUi(runID, {
            after: seq.current.get(runID) ?? 0,
            signal: controller.signal,
            onEvent(item) {
              if (controller.signal.aborted) return;
              if (!received) {
                received = true;
                markReconnecting(runID, false);
              }
              if (item.seq !== undefined) {
                if (item.seq <= (seq.current.get(runID) ?? 0)) return;
                seq.current.set(runID, item.seq);
              }
              const event = AgUi.fact(item.event);
              if (!event) return;
              if (!RunTimeline.isStored(event)) {
                pending.push(event);
                frame ??= requestAnimationFrame(() => flush());
                return;
              }
              if (event.type === "run.finished" || AgUi.terminal(item.event)) {
                finished = true;
                finishedRuns.current.add(runID);
                // The title the model wrote arrives after the run started.
                void refreshSessions().catch(() => undefined);
                refreshSessionTitle();
              }
              if (
                event.type === "run.finished" ||
                (event.type === "tool.finished" && event.tool === "write_file")
              )
                void refreshArtifacts(runID);
              flush(event);
              if (event.type === "subagent.started")
                discover.current(event.childRunID);
            },
          })
          .catch(() => undefined);
        if (!finished && !controller.signal.aborted) {
          markReconnecting(runID, true);
          await waitToRetry(controller.signal);
          if (!controller.signal.aborted) void refreshArtifacts(runID);
        }
      }
      if (following.current.get(runID) === controller)
        following.current.delete(runID);
      markReconnecting(runID, false);
    },
    [markReconnecting, refreshArtifacts, refreshSessions, refreshSessionTitle],
  );

  const show = useCallback(
    (infos: Run.Info[]) => {
      if (!mounted.current) return;
      const incoming = new Map(infos.map((info) => [info.id, info]));
      setRuns((current) => {
        const remaining = new Map(incoming);
        return [
          ...current.map((run) => {
            const info = remaining.get(run.runID);
            remaining.delete(run.runID);
            return info ? RunTimeline.update(run, info) : run;
          }),
          ...Array.from(remaining.values(), fromInfo),
        ];
      });
      infos.forEach((info) => {
        void refreshArtifacts(info.id);
        void follow(info.id);
      });
    },
    [follow, refreshArtifacts],
  );

  useEffect(() => {
    const pending = discovering.current;
    const lifecycle = new AbortController();
    discover.current = (id) => {
      if (
        pending.has(id) ||
        following.current.has(id) ||
        finishedRuns.current.has(id)
      )
        return;
      pending.add(id);
      void discoverRun(id);
    };

    async function discoverRun(id: string) {
      try {
        while (
          !lifecycle.signal.aborted &&
          !following.current.has(id) &&
          !finishedRuns.current.has(id)
        ) {
          const info = await client.run.get(id).catch(() => undefined);
          if (lifecycle.signal.aborted) return;
          if (info) {
            show([info]);
            return;
          }
          await waitToRetry(lifecycle.signal);
        }
      } finally {
        pending.delete(id);
      }
    }

    return () => {
      lifecycle.abort();
      discover.current = () => undefined;
    };
  }, [show]);

  const loadWorkspace = useCallback(async () => {
    const version = ++workspaceVersion.current;
    const current = () =>
      mounted.current && version === workspaceVersion.current;
    const report = (cause: unknown) => {
      if (current()) setError(errorMessage(cause));
    };
    await Promise.all([
      client.agent
        .list()
        .then((agents) => {
          if (current()) setAllAgents(agents);
        })
        .catch(report)
        .finally(() => {
          if (current()) setLoading(false);
        }),
      client.run
        .list({ status: "running", topLevel: "true", limit: 100 })
        .then((page) => {
          if (current()) show(page.items.toReversed());
        })
        .catch(report),
      refreshSessions().catch(report),
      client.settings
        .preferences()
        .then((found) => {
          if (current()) setPreferences(found);
        })
        .catch(() => undefined),
      client.settings
        .get()
        .then((found) => {
          if (current()) setDefaultAgent(found.defaultAgent);
        })
        .catch(() => undefined),
    ]);
  }, [show, refreshSessions]);

  const loadHistory = useCallback(async () => {
    try {
      const page = await client.run.list(standalone);
      if (!mounted.current) return;
      show(page.items.toReversed());
      setHistoryCursor(page.nextCursor);
      setHistoryLoaded(true);
    } catch (cause) {
      if (mounted.current) setHistoryError(errorMessage(cause));
    }
  }, [show]);

  const loadMoreHistory = useCallback(async () => {
    if (!historyCursor) return;
    setHistoryError(null);
    try {
      const page = await client.run.list({
        ...standalone,
        cursor: historyCursor,
      });
      if (!mounted.current) return;
      show(page.items.toReversed());
      setHistoryCursor(page.nextCursor);
    } catch (cause) {
      if (mounted.current) setHistoryError(errorMessage(cause));
    }
  }, [historyCursor, show]);

  const loadConversation = useCallback(async () => {
    const version = ++conversationVersion.current;
    if (!sessionID) return;
    let message: string | null = null;
    try {
      const found = await client.session.get(sessionID);
      if (mounted.current && version === conversationVersion.current) {
        setCurrentSession(found.session);
        setSessions((current) =>
          current.some((item) => item.id === sessionID)
            ? current.map((item) =>
                item.id === sessionID ? found.session : item,
              )
            : current,
        );
        show(found.runs);
      }
      return found;
    } catch (cause) {
      message = errorMessage(cause);
    } finally {
      if (mounted.current && version === conversationVersion.current)
        setConversation({
          id: sessionID,
          loading: false,
          error: message,
        });
    }
  }, [sessionID, show]);

  const invalidateConversation = useCallback(() => {
    conversationVersion.current++;
  }, []);

  useEffect(() => {
    mounted.current = true;
    const cancelLoad = scheduleLoad(loadWorkspace);
    const listening = following.current;
    const requests = artifactRequests.current;
    return () => {
      mounted.current = false;
      cancelLoad();
      cancelSessionFilterTimer();
      cancelTitleRefreshTimer();
      listening.forEach((controller) => controller.abort());
      listening.clear();
      requests.forEach(({ controller }) => controller.abort());
      requests.clear();
    };
  }, [cancelSessionFilterTimer, cancelTitleRefreshTimer, loadWorkspace]);

  useEffect(() => {
    const cancelLoad = scheduleLoad(loadConversation);
    return () => {
      cancelLoad();
      invalidateConversation();
    };
  }, [loadConversation, invalidateConversation]);

  useEffect(() => {
    if (history && !historyLoaded) return scheduleLoad(loadHistory);
  }, [history, historyLoaded, loadHistory]);

  const start = useCallback(
    async (
      task: string,
      agentID: string | null,
      onSessionCreated: (id: string) => void,
      files: File[] = [],
      inputs?: Record<string, unknown>,
    ) => {
      const session =
        sessionID ??
        (
          await client.session
            .create(agentID ? { agentID } : {})
            .catch((cause: unknown) => {
              if (
                cause instanceof Client.Error &&
                cause.status < 500 &&
                cause.status !== 408
              )
                throw cause;
              throw new SendUncertainError(errorMessage(cause));
            })
        ).id;
      if (!sessionID) {
        onSessionCreated(session);
        void refreshSessions().catch(() => undefined);
      }
      try {
        const attachments: string[] = [];
        for (const file of files) {
          const uploaded = await client.session.upload(
            session,
            file,
            file.name,
          );
          attachments.push(uploaded.id);
        }
        const info = await client.run.create({
          ...(task ? { task } : {}),
          ...(inputs === undefined ? {} : { inputs }),
          sessionID: session,
          ...(attachments.length ? { attachments } : {}),
        });
        show([info]);
        void refreshSessions().catch(() => undefined);
      } catch (cause) {
        if (
          cause instanceof Client.Error &&
          cause.status < 500 &&
          cause.status !== 408
        )
          throw cause;
        throw new SendUncertainError(errorMessage(cause));
      }
    },
    [sessionID, show, refreshSessions],
  );

  /** Regenerates a turn, or sends it again edited, in a new branch. Answers with the branch's session ID. */
  const branch = useCallback(
    async (runID: string, task?: string) => {
      if (!sessionID) throw new Error("Only a chat can be branched");
      const made = await client.session.branch(sessionID, {
        runID,
        ...(task === undefined ? {} : { task }),
      });
      if (mounted.current) {
        setCurrentSession(made.session);
        setSessions((current) => [made.session, ...current]);
      }
      show([made.run]);
      void refreshSessions().catch(() => undefined);
      return made.session.id;
    },
    [sessionID, show, refreshSessions],
  );
  const open = useCallback(
    async (runID: string) => {
      const info = await client.run.get(runID);
      show([info]);
    },
    [show],
  );
  const cancel = useCallback((runID: string) => client.run.cancel(runID), []);
  const reply = useCallback(
    (
      requestID: string,
      value: Permission.Reply,
      message?: string,
      remember?: boolean,
      edit?: Permission.Edit,
    ) =>
      settledOr(
        requestID,
        client.permission.reply(requestID, value, message, remember, edit),
      ),
    [],
  );
  const answer = useCallback(
    (runID: string, requestID: string, text: string) =>
      settledOr(
        requestID,
        client.run.input(runID, { requestID, answer: text }),
      ),
    [],
  );
  const loadRules = useCallback(async () => {
    setRules(await client.permission.rules());
  }, []);
  const forget = useCallback(
    async (ruleID: string) => {
      await client.permission.forget(ruleID);
      await loadRules();
    },
    [loadRules],
  );
  const agentName = useCallback(
    (id: string) => allAgents.find((item) => item.id === id)?.name ?? id,
    [allAgents],
  );
  const search = useCallback(
    (query: Search.Query) => client.search.query(query),
    [],
  );

  return {
    runs,
    sessions,
    session:
      sessionID && currentSession?.id === sessionID
        ? currentSession
        : sessions.find((item) => item.id === sessionID),
    sessionsTotal,
    sessionCounts,
    sessionFilter,
    showArchived,
    recentAgentIDs,
    search,
    agents: allAgents.filter((item) => item.mode !== "subagent"),
    agentName,
    loading,
    sessionsLoading,
    error,
    historyError,
    hasMoreHistory: historyCursor !== null,
    loadMoreHistory,
    historyLoading: history && !historyLoaded && !historyError,
    reloadHistory: () => {
      setHistoryError(null);
      return loadHistory();
    },
    conversationLoading:
      sessionID !== null &&
      (conversation?.id !== sessionID || conversation.loading),
    conversationError:
      conversation?.id === sessionID ? conversation?.error : null,
    reload: () => {
      setLoading(true);
      setError(null);
      return loadWorkspace();
    },
    reloadConversation: () => {
      if (sessionID)
        setConversation({ id: sessionID, loading: true, error: null });
      return loadConversation();
    },
    refreshSessions,
    setSessionFilter,
    setShowArchived,
    loadMoreSessions,
    updateSession,
    deleteSession,
    pinnedAgentIDs: preferences.pinnedAgentIDs,
    defaultAgent,
    updatePreferences,
    refreshArtifacts,
    start,
    branch,
    cancel,
    reply,
    answer,
    rules,
    loadRules,
    forget,
    open,
    reconnecting,
  };
}

// Don't start a request for an effect that is torn down before the current task ends.
function scheduleLoad(load: () => Promise<unknown>) {
  let canceled = false;
  queueMicrotask(() => {
    if (!canceled) void load();
  });
  return () => {
    canceled = true;
  };
}

function waitToRetry(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const abort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, RETRY_MS);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** A reply that was refused or whose response was lost shows the decision the server stored, when there is one. */
function settledOr(requestID: string, sent: Promise<void>) {
  return sent.catch(async (cause: unknown) => {
    const settled = await client.wait.settled(requestID);
    if (settled) return settled;
    throw cause;
  });
}
