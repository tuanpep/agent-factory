import type { ErrorBody } from "@xone/contracts/error";
import { ToolboxManifest } from "@xone/contracts/toolbox-manifest";

import {
  type Issues,
  toIssues,
  type PathLabelOptions,
} from "@/app/_lib/issues";

export type ManifestTextResult =
  | { ok: true; manifest: ToolboxManifest.Info }
  | { ok: false; issue: "empty" | "invalidJson" }
  | { ok: false; issues: Issues };

/** Parse pasted JSON text and validate it against the manifest schema. */
export function parseManifestText(text: string): ManifestTextResult {
  if (!text.trim()) return { ok: false, issue: "empty" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, issue: "invalidJson" };
  }
  const parsed = ToolboxManifest.parse(value);
  if ("errors" in parsed) return { ok: false, issues: toIssues(parsed.errors) };
  return { ok: true, manifest: parsed.manifest };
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

const SERVER_FIELD = /(?:^|; )([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*): /g;

/**
 * The server flattens field errors into `path: message; path: message` for
 * bad requests. Recover those paths so the dialog can still map them to fields.
 */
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

export const MANIFEST_LABELS: PathLabelOptions = {
  labels: {
    apiVersion: "API version",
    authorizationUrl: "Authorization URL",
    document: "Document",
    expect: "Expectations",
    flow: "Flow",
    hosts: "Allowed hosts",
    in: "Location",
    matchesOutputSchema: "Matches output schema",
    operation: "Operation",
    overlay: "Overlay",
    scopes: "Scopes",
    status: "Status",
    tokenUrl: "Token URL",
  },
};
