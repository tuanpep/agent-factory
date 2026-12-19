import type { Permission } from "@xone/contracts/permission";

/** Answers one permission request, optionally with edited arguments. */
export type OnReply = (
  requestID: string,
  reply: Permission.Reply,
  message?: string,
  remember?: boolean,
  edit?: Permission.Edit,
) => Promise<void>;

/** Answers one pending ask_user question of a run. */
export type OnAnswer = (
  runID: string,
  requestID: string,
  answer: string,
) => Promise<void>;
