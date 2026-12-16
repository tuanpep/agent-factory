"use client";

import { Client } from "@xone/contracts/client";
import type { Agent } from "@xone/contracts/agent";
import type { Event } from "@xone/contracts/event";
import type { Permission } from "@xone/contracts/permission";
import type { Run } from "@xone/contracts/run";
import type { Session } from "@xone/contracts/session";
import { useCallback, useEffect, useRef, useState } from "react";

import { errorMessage } from "./format";
import {
  applyEvent,
  fromInfo,
  isStored,
  updateRunInfo,
  type RunView,
} from "./run-state";

const client = Client.create();
const RETRY_MS = 1000;

export class SendUncertainError extends Error {
  readonly name = "SendUncertainError";
}

export function useAgentRuns(sessionID: string | null, history: boolean) {
  const [runs, setRuns] = useState<RunView[]>([]);
  const [allAgents, setAllAgents] = useState<Agent.Summary[]>([]);
  const [sessions, setSessions] = useState<Session.Info[]>([]);
  const [rules, setRules] = useState<Permission.SavedRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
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
  const conversationVersion = useRef(0);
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

  const refreshSessions = useCallback(async () => {
    const version = ++sessionListVersion.current;
    const found = await client.session.list();
    if (mounted.current && version === sessionListVersion.current)
      setSessions(found);
  }, []);

  const updateSession = useCallback(
    async (id: string, input: Session.UpdateInput) => {
      const updated = await client.session.update(id, input);
      if (mounted.current)
        setSessions((current) =>
          current.map((item) => (item.id === id ? updated : item)),
        );
      return updated;
    },
    [],
  );
  const deleteSession = useCallback(async (id: string) => {
    await client.session.remove(id);
    if (mounted.current)
      setSessions((current) => current.filter((item) => item.id !== id));
  }, []);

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
            const streamed = batch.reduce(applyEvent, run);
            return event ? applyEvent(streamed, event) : streamed;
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
          .events(runID, {
            after: seq.current.get(runID) ?? 0,
            signal: controller.signal,
            onEvent(event) {
              if (controller.signal.aborted) return;
              if (!received) {
                received = true;
                markReconnecting(runID, false);
              }
              if (!isStored(event)) {
                pending.push(event);
                frame ??= requestAnimationFrame(() => flush());
                return;
              }
              if (event.seq <= (seq.current.get(runID) ?? 0)) return;
              seq.current.set(runID, event.seq);
              if (event.type === "run.finished") {
                finished = true;
                finishedRuns.current.add(runID);
                // The title the model wrote arrives after the run started.
                void refreshSessions().catch(() => undefined);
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
    [markReconnecting, refreshArtifacts, refreshSessions],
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
            return info ? updateRunInfo(run, info) : run;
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
        .list()
        .then((infos) => {
          if (current())
            show(
              infos
                .filter(
                  (info) => !info.parentRunID && info.status === "running",
                )
                .reverse(),
            );
        })
        .catch(report),
      refreshSessions().catch(report),
    ]);
  }, [show, refreshSessions]);

  const loadHistory = useCallback(async () => {
    try {
      const infos = await client.run.list();
      if (!mounted.current) return;
      show(
        infos.filter((info) => !info.parentRunID && !info.sessionID).reverse(),
      );
      setHistoryLoaded(true);
    } catch (cause) {
      if (mounted.current) setHistoryError(errorMessage(cause));
    }
  }, [show]);

  const loadConversation = useCallback(async () => {
    const version = ++conversationVersion.current;
    if (!sessionID) return;
    let message: string | null = null;
    try {
      const found = await client.session.get(sessionID);
      if (mounted.current && version === conversationVersion.current) {
        setSessions((current) =>
          current.some((item) => item.id === sessionID)
            ? current
            : [found.session, ...current],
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
      listening.forEach((controller) => controller.abort());
      listening.clear();
      requests.forEach(({ controller }) => controller.abort());
      requests.clear();
    };
  }, [loadWorkspace]);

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
        const info = await client.run.create({ task, sessionID: session });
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
    ) => client.permission.reply(requestID, value, message, remember),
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

  return {
    runs,
    sessions,
    agents: allAgents.filter((item) => item.mode !== "subagent"),
    agentName,
    loading,
    error,
    historyError,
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
    updateSession,
    deleteSession,
    refreshArtifacts,
    start,
    cancel,
    reply,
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
