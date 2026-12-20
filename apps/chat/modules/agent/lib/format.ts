/** Indents JSON for reading; anything else is returned as it came. */
export function prettyJson(text: string): string {
  const value = parseJson(text);
  return value === undefined ? text : JSON.stringify(value, null, 2);
}

/** A one-line hint of a tool call's arguments, such as the file it reads. */
export function summarizeArguments(text: string): string {
  const value = parseJson(text);
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return text;
  return Object.values(value)
    .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
    .join(" · ");
}

/** A session's agent name and pinned version; older sessions have no recorded version. */
export function sessionAgentLabel(
  session: { agent: string; agentVersion?: number },
  versionLabel: (version: number) => string,
): string {
  return session.agentVersion === undefined
    ? session.agent
    : `${session.agent} · ${versionLabel(session.agentVersion)}`;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const kilobytes = bytes / 1024;
  return kilobytes < 1024
    ? `${kilobytes.toFixed(1)} KB`
    : `${(kilobytes / 1024).toFixed(1)} MB`;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}
