import { AgUi } from "@xone/contracts/ag-ui";
import type { Event } from "@xone/contracts/event";
import { Sse } from "@xone/contracts/sse";

/** SSE body of the AG-UI expansion of `events`, after the first-party cursor. */
export function agUiBody(
  run: AgUi.RunRef,
  events: readonly Event.Streamed[],
  after = 0,
) {
  return AgUi.expand(run, events)
    .filter((frame) => frame.seq === undefined || frame.seq > after)
    .map((frame) => Sse.encode("event", frame.event, frame.seq))
    .join("");
}

/** Expansion sequence of the last stored frame, for reconnect assertions. */
export function agUiAfter(run: AgUi.RunRef, events: readonly Event.Streamed[]) {
  return AgUi.expand(run, events).findLast((frame) => frame.seq !== undefined)
    ?.seq;
}
