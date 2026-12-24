import type { Permission } from "@xone/contracts/permission";
import type { Wait } from "@xone/contracts/wait";

/**
 * Answers one permission request, optionally with edited arguments. Resolves with the stored decision when the
 * request was already closed.
 */
export type OnReply = (
  requestID: string,
  reply: Permission.Reply,
  message?: string,
  remember?: boolean,
  edit?: Permission.Edit,
) => Promise<Wait.Info | void>;

/** Answers one pending ask_user question of a run. */
export type OnAnswer = (
  runID: string,
  requestID: string,
  answer: string,
) => Promise<Wait.Info | void>;
