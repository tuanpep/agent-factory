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

export function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}
