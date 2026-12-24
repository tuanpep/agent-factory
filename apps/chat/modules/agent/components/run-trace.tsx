"use client";

import { Stack } from "@mantine/core";
import { RunCall } from "@xone/ui/components/run-call";
import { RunNote } from "@xone/ui/components/run-note";
import { RunTimeline } from "@xone/contracts/run-timeline";

import type { RunView } from "../lib/run-state";

/** The agent's steps in order, with every call's arguments and result. */
export function RunTrace({
  run,
  onOpen,
}: {
  run: RunView;
  onOpen: (runID: string) => Promise<void>;
}) {
  const ended = run.status !== "running";
  return (
    <Stack gap="xs">
      {run.trace.map((item, index) =>
        item.kind === "tool" ? (
          <RunCall
            key={`${item.step}:${item.callID}`}
            call={item}
            state={RunTimeline.toolState(item, ended)}
            onOpenRun={(runID) => void onOpen(runID)}
          />
        ) : (
          <RunNote key={`${item.kind}-${index}`} item={item} />
        ),
      )}
    </Stack>
  );
}
