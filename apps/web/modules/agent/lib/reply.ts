import type { Permission } from "@xone/contracts/permission";

/** Answers one permission request. */
export type OnReply = (
  requestID: string,
  reply: Permission.Reply,
  message?: string,
  remember?: boolean,
) => Promise<void>;
