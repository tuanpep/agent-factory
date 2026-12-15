"use client";

import { Client } from "@xone/contracts/client";
import type { Agent } from "@xone/contracts/agent";
import type { Permission } from "@xone/contracts/permission";
import type { Run } from "@xone/contracts/run";
import type { Session } from "@xone/contracts/session";
import { useCallback, useEffect, useRef, useState } from "react";

import { errorMessage } from "./format";
import { applyEvent, fromInfo, isStored, type RunView } from "./run-state";

/** Same origin: Next.js forwards /api/* to the agent server, so the browser never holds a key. */
const client = Client.create();
const HISTORY = 10;
const RETRY_MS = 1000;

/**
 * Runs live on the server. This page lists recent ones and follows each until it finishes, resuming
 * from the last event seen if the connection drops. Leaving the page stops listening, not the run.
 */
export function useAgentRuns() {
  const [runs, setRuns] = useState<RunView[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Every agent, subagents included, so saved approvals can name theirs. */
  const [allAgents, setAllAgents] = useState<Agent.Summary[]>([]);
  /** The chosen agent's ID. */
  const [agent, setAgent] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session.Info[]>([]);
  const [rules, setRules] = useState<Permission.SavedRule[]>([]);
  const [sessionID, setSessionID] = useState<string | null>(null);
  const following = useRef(new Map<string, AbortController>());
  const seq = useRef(new Map<string, number>());

  const patch = useCallback(
    (runID: string, update: (run: RunView) => RunView) => {
      setRuns((current) =>
        current.map((run) => (run.runID === runID ? update(run) : run)),
      );
    },
    [],
  );

  const follow = useCallback(
    async (runID: string) => {
      if (following.current.has(runID)) return;
      const controller = new AbortController();
      following.current.set(runID, controller);
      const state = { finished: false };
      while (!state.finished && !controller.signal.aborted) {
        await client.run
          .events(runID, {
            after: seq.current.get(runID) ?? 0,
            signal: controller.signal,
            onEvent(event) {
              // Live-only events (text.delta) have no seq and must not move the resume point.
              if (isStored(event)) seq.current.set(runID, event.seq);
              if (event.type === "run.finished") state.finished = true;
              patch(runID, (run) => applyEvent(run, event));
            },
          })
          .catch(() => undefined);
        // The stream ended without run.finished: the connection dropped. Resume from the last seq.
        if (!state.finished && !controller.signal.aborted)
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
      following.current.delete(runID);
    },
    [patch],
  );

  const show = useCallback(
    (infos: Run.Info[]) => {
      setRuns((current) => [
        ...current,
        ...infos
          .filter((info) => !current.some((run) => run.runID === info.id))
          .map(fromInfo),
      ]);
      infos.forEach((info) => void follow(info.id));
    },
    [follow],
  );

  useEffect(() => {
    const listening = following.current;
    client.run
      .list()
      .then((infos) => show(infos.slice(0, HISTORY).reverse()))
      .catch((cause: unknown) => setError(errorMessage(cause)));
    client.agent
      .list()
      .then((list) => {
        setAllAgents(list);
        const first = list.find((item) => item.mode !== "subagent");
        setAgent((current) => current ?? first?.id ?? null);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
    client.session
      .list()
      .then(setSessions)
      .catch((cause: unknown) => setError(errorMessage(cause)));
    return () => listening.forEach((controller) => controller.abort());
  }, [show]);

  const refreshSessions = useCallback(
    () =>
      client.session
        .list()
        .then(setSessions)
        .catch((cause: unknown) => setError(errorMessage(cause))),
    [],
  );

  const start = useCallback(
    async (task: string) => {
      setError(null);
      await client.run
        .create(
          sessionID
            ? { task, sessionID }
            : { task, ...(agent ? { agentID: agent } : {}) },
        )
        .then((info) => {
          show([info]);
          if (sessionID) void refreshSessions();
        })
        .catch((cause: unknown) => setError(errorMessage(cause)));
    },
    [show, agent, sessionID, refreshSessions],
  );

  /** Shows a run that is not on the page yet, such as a subagent's. */
  const open = useCallback(
    async (runID: string) => {
      await client.run
        .get(runID)
        .then((info) => show([info]))
        .catch((cause: unknown) => setError(errorMessage(cause)));
    },
    [show],
  );

  /** Starts an empty session with the chosen agent and selects it. */
  const createSession = useCallback(async () => {
    setError(null);
    await client.session
      .create(agent ? { agentID: agent } : {})
      .then((session) => {
        setSessions((current) => [session, ...current]);
        setSessionID(session.id);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [agent]);

  /** Selects a session and loads its runs; `null` leaves sessions. */
  const selectSession = useCallback(
    async (id: string | null) => {
      setSessionID(id);
      if (!id) return;
      await client.session
        .get(id)
        .then((found) => show(found.runs))
        .catch((cause: unknown) => setError(errorMessage(cause)));
    },
    [show],
  );

  const cancel = useCallback(async (runID: string) => {
    setError(null);
    await client.run
      .cancel(runID)
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, []);
  const reply = useCallback(
    (
      requestID: string,
      value: Permission.Reply,
      message?: string,
      remember?: boolean,
    ) => client.permission.reply(requestID, value, message, remember),
    [],
  );
  const loadRules = useCallback(
    () =>
      client.permission
        .rules()
        .then(setRules)
        .catch((cause: unknown) => setError(errorMessage(cause))),
    [],
  );
  const forget = useCallback(
    async (ruleID: string) => {
      await client.permission
        .forget(ruleID)
        .catch((cause: unknown) => setError(errorMessage(cause)));
      await loadRules();
    },
    [loadRules],
  );
  /** An agent's current name; the ID when it no longer exists. */
  const agentName = useCallback(
    (id: string) => allAgents.find((item) => item.id === id)?.name ?? id,
    [allAgents],
  );
  /** Hides finished runs from this page; they stay stored on the server. */
  const clear = useCallback(
    () =>
      setRuns((current) => current.filter((run) => run.status === "running")),
    [],
  );

  return {
    runs,
    error,
    agents: allAgents.filter((item) => item.mode !== "subagent"),
    agentName,
    agent,
    setAgent,
    sessions,
    sessionID,
    createSession,
    selectSession,
    open,
    start,
    cancel,
    reply,
    rules,
    loadRules,
    forget,
    clear,
  };
}
