"use client";

import { Client } from "@xone/contracts/client";
import type { Event } from "@xone/contracts/event";
import { useEffect, useState } from "react";

import { client } from "./client";
import { errorMessage } from "./errors";

const RETRY_MS = 1000;
const MAX_FAILURES = 5;

/**
 * A run's stored events, followed until it finishes. A dropped stream resumes after the last `seq` seen.
 * `live` says the run was still running, so a stream that ends early is opened again.
 */
export function useRunEvents(runID: string, live: boolean) {
  const [events, setEvents] = useState<Event.Info[]>([]);
  const [error, setError] = useState<string>();
  const [settled, setSettled] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Read once: the run finishing must not restart the stream.
  const [wasLive] = useState(live);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let after = 0;
    let failures = 0;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function follow() {
      const ended = (failure?: unknown) => {
        if (signal.aborted) return;
        if (finished || (failure === undefined && !wasLive)) {
          setReconnecting(false);
          setSettled(true);
          return;
        }
        if (
          failure !== undefined &&
          (refused(failure) || ++failures > MAX_FAILURES)
        ) {
          setReconnecting(false);
          setError(errorMessage(failure));
          return;
        }
        setReconnecting(true);
        timer = setTimeout(follow, RETRY_MS);
      };
      void client.run
        .events(runID, {
          after,
          signal,
          onEvent: (event) => {
            if (signal.aborted || !("seq" in event) || event.seq <= after)
              return;
            after = event.seq;
            failures = 0;
            finished ||= event.type === "run.finished";
            setReconnecting(false);
            setEvents((previous) => [...previous, event]);
          },
        })
        .then(() => ended(), ended);
    }

    follow();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [runID, attempt, wasLive]);

  return {
    events,
    error,
    settled,
    reconnecting,
    retry: () => {
      setEvents([]);
      setError(undefined);
      setSettled(false);
      setAttempt((value) => value + 1);
    },
  };
}

/** An answer that trying again will not change. */
function refused(cause: unknown) {
  return (
    cause instanceof Client.Error && cause.status < 500 && cause.status !== 408
  );
}
