import type { ErrorBody } from "@xone/contracts/error";
import { Manifest } from "@xone/contracts/manifest";

import type { Issues, PathLabelOptions } from "@/app/_lib/issues";
import { parseYaml, YamlError } from "./yaml";

export type AgentManifestError = "empty" | "invalidJson" | "invalidYaml";

export type ParsedAgentManifest =
  | { ok: true; manifest: Manifest.AgentInfo }
  | { ok: false; error: AgentManifestError }
  | { ok: false; issues: Issues };

type FoundIssue = { path: PropertyKey[]; message: string };

/** Dotted issue keys for the manifest field summary; root problems land on `manifest`. */
export function manifestIssues(found: readonly FoundIssue[]): Issues {
  return Object.fromEntries(
    found.map((issue) => [
      issue.path.length === 0 ? "manifest" : issue.path.map(String).join("."),
      issue.message,
    ]),
  );
}

export const MANIFEST_LABELS: PathLabelOptions = {
  labels: {
    apiVersion: "API version",
    lock: "Lock",
    permission: "Permissions",
    prompts: "Prompt blocks",
    provider: "Model provider",
    subagents: "Subagents",
    tools: "Tools",
    xoneId: "Yellow Duck ID",
  },
};

/** Parse a pasted agent manifest (YAML or JSON) and validate it against the contracts schema. */
export function parseAgentManifest(text: string): ParsedAgentManifest {
  if (text.trim() === "") return { ok: false, error: "empty" };
  const trimmed = text.trim();
  let value: unknown;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      value = JSON.parse(trimmed) as unknown;
    } catch {
      return { ok: false, error: "invalidJson" };
    }
  } else {
    try {
      value = parseYaml(text);
    } catch (cause) {
      if (cause instanceof YamlError)
        return { ok: false, error: "invalidYaml" };
      return { ok: false, error: "invalidYaml" };
    }
  }
  const parsed = Manifest.AgentInfo.safeParse(value);
  return parsed.success
    ? { ok: true, manifest: parsed.data }
    : { ok: false, issues: manifestIssues(parsed.error.issues) };
}

/** Read the attachment name from a Content-Disposition header, falling back when it is absent. */
export function filenameFromDisposition(
  header: string | null | undefined,
  fallback: string,
): string {
  if (!header) return fallback;
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1]?.trim() || fallback;
}

const SERVER_FIELD = /(?:^|; )([A-Za-z0-9_.-]+): /g;

/** Recover the server's flattened `path: message; path: message` errors as field entries. */
export function fieldErrorsFromMessage(message: string): ErrorBody.Field[] {
  const matches = [...message.matchAll(SERVER_FIELD)];
  return matches.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end =
      index + 1 < matches.length ? matches[index + 1]!.index : message.length;
    const rawPath = match[1] ?? "";
    return {
      path: rawPath
        .split(".")
        .map((part) => (/^\d+$/.test(part) ? Number(part) : part)),
      message: message.slice(start, end).trim(),
    };
  });
}

/** Save an exported manifest through a temporary object URL and release it after the click. */
export function downloadManifest(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
