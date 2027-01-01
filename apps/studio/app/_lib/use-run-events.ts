"use client";

import { AgUi } from "@xone/contracts/ag-ui";
import { Client } from "@xone/contracts/client";
import type { Event } from "@xone/contracts/event";
import { useEffect, useState } from "react";

import { client } from "./client";
import { errorMessage } from "./errors";

const RETRY_MS = 1000;
const MAX_FAILURES = 5;

type Followed = {
  key: string;
  events: Event.Info[];
  error?: string;
  settled: boolean;
  reconnecting: boolean;
};

const empty = (key: string): Followed => ({
  key,
  events: [],
  settled: false,
  reconnecting: false,
});

/**
 * A run's stored events, recovered from its AG-UI stream until it finishes. A dropped stream resumes after the last
 * expansion `seq` seen. `live` says the run was still running, so a stream that ends early is opened again. Without a
 * run ID nothing is followed, and another run ID starts afresh.
 */
export function useRunEvents(runID: string | undefined, live: boolean) {
  const [attempt, setAttempt] = useState(0);
  const key = `${runID}:${attempt}`;
  const [state, setState] = useState(() => empty(key));
  const current = state.key === key ? state : empty(key);
  // Read once for each run: the run finishing must not restart the stream.
  const [first, setFirst] = useState({ runID, live });
  if (first.runID !== runID) setFirst({ runID, live });
  const wasLive = first.runID === runID ? first.live : live;

  useEffect(() => {
    if (runID === undefined) return;
    const followed = runID;
    const controller = new AbortController();
    const change = (next: (previous: Followed) => Partial<Followed>) =>
      setState((previous) => {
        const base = previous.key === key ? previous : empty(key);
        return { ...base, ...next(base) };
      });
    const { signal } = controller;
    let after = 0;
    let failures = 0;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function follow() {
      const ended = (failure?: unknown) => {
        if (signal.aborted) return;
        if (finished || (failure === undefined && !wasLive)) {
          change(() => ({ reconnecting: false, settled: true }));
          return;
        }
        if (
          failure !== undefined &&
          (refused(failure) || ++failures > MAX_FAILURES)
        ) {
          change(() => ({ reconnecting: false, error: errorMessage(failure) }));
          return;
        }
        change(() => ({ reconnecting: true }));
        timer = setTimeout(follow, RETRY_MS);
      };
      void client.run
        .agUi(followed, {
          after,
          signal,
          onEvent: (frame) => {
            if (signal.aborted || frame.seq === undefined || frame.seq <= after)
              return;
            after = frame.seq;
            failures = 0;
            const event = AgUi.fact(frame.event);
            if (!event || !("seq" in event)) return;
            finished ||= event.type === "run.finished";
            change((previous) => ({
              reconnecting: false,
              events: [...previous.events, event],
            }));
          },
        })
        .then(() => ended(), ended);
    }

    follow();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [runID, key, wasLive]);

  return {
    events: current.events,
    error: current.error,
    settled: current.settled,
    reconnecting: current.reconnecting,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** An answer that trying again will not change. */
function refused(cause: unknown) {
  return (
    cause instanceof Client.Error && cause.status < 500 && cause.status !== 408
  );
}
