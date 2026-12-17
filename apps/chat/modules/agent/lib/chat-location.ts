export const historyHref = "?view=runs";
export const libraryHref = "?view=library";

export function conversationHref(id: string) {
  return `?${new URLSearchParams({ chat: id })}`;
}
