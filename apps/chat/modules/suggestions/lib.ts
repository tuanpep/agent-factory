import type { Inbox } from "@xone/contracts/inbox";
import type { Memory } from "@xone/contracts/memory";

/** Something worth pointing out. It only says where to look; nothing here does anything. */
export type Suggestion =
  | { kind: "expiring"; count: number }
  | { kind: "results"; count: number }
  | { kind: "memory"; count: number };

const DAY = 24 * 60 * 60 * 1000;

/** Worked out from lists the person can already open, most urgent first. No model is asked. */
export function suggestions(
  inbox: readonly Inbox.Info[],
  memories: readonly Pick<Memory.Info, "status">[],
  now: number,
): Suggestion[] {
  const open = inbox.filter((item) => !item.closedAt);
  const expiring = open.filter((item) => {
    if (item.sourceKind !== "wait" && item.sourceKind !== "approval")
      return false;
    if (!item.expiresAt) return false;
    const left = Date.parse(item.expiresAt) - now;
    return left > 0 && left <= DAY;
  });
  const results = open.filter((item) => item.kind === "result" && !item.readAt);
  const pending = memories.filter((memory) => memory.status === "pending");
  return (
    [
      { kind: "expiring", count: expiring.length },
      { kind: "results", count: results.length },
      { kind: "memory", count: pending.length },
    ] as const
  ).filter((entry) => entry.count > 0);
}

const key = (userID: string) => `chat-suggestions:${userID}`;

/** Off until this person turns it on, on this browser. */
export const suggestionsOn = (userID: string) =>
  window.localStorage.getItem(key(userID)) === "on";

export function setSuggestionsOn(userID: string, on: boolean) {
  if (on) window.localStorage.setItem(key(userID), "on");
  else window.localStorage.removeItem(key(userID));
}
