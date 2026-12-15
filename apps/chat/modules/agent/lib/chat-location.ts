export const historyHref = "?view=runs";

export function conversationHref(id: string) {
  return `?${new URLSearchParams({ chat: id })}`;
}
