import type { ErrorBody } from "@xone/contracts/error";
import { Manifest } from "@xone/contracts/manifest";

import type { Issues, PathLabelOptions } from "@/app/_lib/issues";
import { parseYaml, YamlError } from "./yaml";

export type RegistryManifestKind = "skill" | "prompt" | "policy";

export const REGISTRY_MANIFEST_KINDS: readonly RegistryManifestKind[] = [
  "skill",
  "prompt",
  "policy",
];

export type ManifestParseError =
  | "empty"
  | "invalidJson"
  | "invalidYaml"
  | "missingFrontmatter"
  | "invalidZip"
  | "missingSkillFile"
  | "unsupportedZip";

export type RegistryManifestPayload =
  | { kind: "skill"; manifest: Manifest.Skill }
  | { kind: "prompt"; manifest: Manifest.Prompt }
  | { kind: "policy"; manifest: Manifest.Policy };

export type ParsedRegistryManifest =
  | { ok: true; input: RegistryManifestPayload }
  | { ok: false; error: ManifestParseError }
  | { ok: false; issues: Issues };

export type SkillArchive =
  | { ok: true; markdown: string; files: Manifest.SkillFile[] }
  | { ok: false; error: ManifestParseError };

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
    body: "Body",
    files: "Files",
    lock: "Lock",
    metadata: "Metadata",
    noRemember: "Never remembered tools",
    permission: "Permissions",
    rules: "Rules",
    xoneId: "Yellow Duck ID",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseStructured(
  text: string,
): { ok: true; value: unknown } | { ok: false; error: ManifestParseError } {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return { ok: true, value: JSON.parse(trimmed) as unknown };
    } catch {
      return { ok: false, error: "invalidJson" };
    }
  }
  try {
    return { ok: true, value: parseYaml(text) };
  } catch (cause) {
    if (cause instanceof YamlError) return { ok: false, error: "invalidYaml" };
    return { ok: false, error: "invalidYaml" };
  }
}

function parseMarkdown(
  text: string,
):
  | { ok: true; frontmatter: Record<string, unknown>; body: string }
  | { ok: false; error: ManifestParseError } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---")
    return { ok: false, error: "missingFrontmatter" };
  let end = -1;
  for (let index = 1; index < lines.length; index++) {
    if (lines[index]?.trim() === "---") {
      end = index;
      break;
    }
  }
  if (end < 0) return { ok: false, error: "missingFrontmatter" };
  let frontmatter: unknown;
  try {
    frontmatter = parseYaml(lines.slice(1, end).join("\n"));
  } catch {
    return { ok: false, error: "invalidYaml" };
  }
  if (!isRecord(frontmatter)) return { ok: false, error: "invalidYaml" };
  return { ok: true, frontmatter, body: lines.slice(end + 1).join("\n") };
}

function parseWithSchema<T>(
  schema: {
    safeParse(
      value: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: FoundIssue[] } };
  },
  value: unknown,
): { ok: true; manifest: T } | { ok: false; issues: Issues } {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, manifest: parsed.data }
    : { ok: false, issues: manifestIssues(parsed.error.issues) };
}

/** Parse pasted text, or the SKILL.md text extracted from a zip, into a registry import payload. */
export function parseRegistryManifest(
  kind: RegistryManifestKind,
  text: string,
  files: readonly Manifest.SkillFile[] = [],
): ParsedRegistryManifest {
  if (text.trim() === "") return { ok: false, error: "empty" };
  const trimmed = text.trimStart();
  const jsonLike = trimmed.startsWith("{") || trimmed.startsWith("[");
  if (jsonLike) {
    const parsed = parseStructured(text);
    if (!parsed.ok) return parsed;
    if (kind === "policy") {
      const result = parseWithSchema(Manifest.Policy, parsed.value);
      return result.ok
        ? { ok: true, input: { kind, manifest: result.manifest } }
        : result;
    }
    if (kind === "prompt") {
      const result = parseWithSchema(Manifest.Prompt, parsed.value);
      return result.ok
        ? { ok: true, input: { kind, manifest: result.manifest } }
        : result;
    }
    const result = parseWithSchema(
      Manifest.Skill,
      isRecord(parsed.value)
        ? { files: [...files], ...parsed.value }
        : parsed.value,
    );
    return result.ok
      ? { ok: true, input: { kind, manifest: result.manifest } }
      : result;
  }
  if (kind === "policy") {
    const parsed = parseStructured(text);
    if (!parsed.ok) return parsed;
    const result = parseWithSchema(Manifest.Policy, parsed.value);
    return result.ok
      ? { ok: true, input: { kind, manifest: result.manifest } }
      : result;
  }
  const markdown = parseMarkdown(text);
  if (!markdown.ok) return markdown;
  if (kind === "prompt") {
    const result = parseWithSchema(Manifest.Prompt, {
      ...markdown.frontmatter,
      body: markdown.body,
    });
    return result.ok
      ? { ok: true, input: { kind, manifest: result.manifest } }
      : result;
  }
  const result = parseWithSchema(Manifest.Skill, {
    ...markdown.frontmatter,
    body: markdown.body,
    files: [...files],
  });
  return result.ok
    ? { ok: true, input: { kind, manifest: result.manifest } }
    : result;
}

/** Infer the manifest kind from a selected file name before the user can override it. */
export function inferManifestKind(
  fileName: string,
  text?: string,
): RegistryManifestKind | undefined {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".zip")) return "skill";
  if (lower === "skill.md" || lower.endsWith("/skill.md")) return "skill";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) {
    if (
      text !== undefined &&
      /apiVersion:\s*xone\.dev\/policy\/v1/.test(text)
    ) {
      return "policy";
    }
    return "policy";
  }
  if (text !== undefined && /apiVersion:\s*xone\.dev\/policy\/v1/.test(text)) {
    return "policy";
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "prompt";
  return undefined;
}

/** The default download name when the server omits Content-Disposition. */
export function manifestFileName(
  name: string,
  kind: RegistryManifestKind,
): string {
  if (kind === "skill") return `${name}.zip`;
  if (kind === "prompt") return `${name}.md`;
  return `${name}.yaml`;
}

function base64Encode(bytes: Uint8Array): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    out += alphabet[first >> 2];
    out += alphabet[((first & 3) << 4) | ((second ?? 0) >> 4)];
    out +=
      second === undefined
        ? "="
        : alphabet[((second & 15) << 2) | ((third ?? 0) >> 6)];
    out += third === undefined ? "=" : alphabet[third & 63];
  }
  return out;
}

function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    return Promise.reject(new Error("DecompressionStream is unavailable"));
  }
  const copy = new ArrayBuffer(data.byteLength);
  new Uint8Array(copy).set(data);
  const stream = new Blob([copy])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream)
    .arrayBuffer()
    .then((buffer) => new Uint8Array(buffer));
}

/** Read a stored or deflated zip skill archive: `<name>/SKILL.md` and the sibling attached files. */
export async function readSkillZip(bytes: Uint8Array): Promise<SkillArchive> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const searchStart = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= searchStart; offset--) {
    if (offset >= 0 && view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) return { ok: false, error: "invalidZip" };
  const entryCount = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  type Entry = {
    name: string;
    method: number;
    compressedSize: number;
    localOffset: number;
  };
  const entries: Entry[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    if (
      cursor + 46 > bytes.length ||
      view.getUint32(cursor, true) !== 0x02014b50
    ) {
      return { ok: false, error: "invalidZip" };
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder
      .decode(bytes.slice(cursor + 46, cursor + 46 + nameLength))
      .replace(/\\/g, "/");
    entries.push({ name, method, compressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  const readEntry = async (
    entry: Entry,
  ): Promise<Uint8Array | { error: ManifestParseError }> => {
    if (
      entry.localOffset + 30 > bytes.length ||
      view.getUint32(entry.localOffset, true) !== 0x04034b50
    ) {
      return { error: "invalidZip" };
    }
    const nameLength = view.getUint16(entry.localOffset + 26, true);
    const extraLength = view.getUint16(entry.localOffset + 28, true);
    const start = entry.localOffset + 30 + nameLength + extraLength;
    const raw = bytes.slice(start, start + entry.compressedSize);
    if (entry.method === 0) return raw;
    if (entry.method === 8) {
      try {
        return await inflate(raw);
      } catch {
        return { error: "unsupportedZip" };
      }
    }
    return { error: "unsupportedZip" };
  };
  const files = entries.filter(
    (entry) => !entry.name.endsWith("/") && !entry.name.startsWith("__MACOSX/"),
  );
  const skillEntry = [...files]
    .filter(
      (entry) => entry.name.split("/").at(-1)?.toLowerCase() === "skill.md",
    )
    .sort(
      (left, right) =>
        left.name.split("/").length - right.name.split("/").length,
    )[0];
  if (!skillEntry) return { ok: false, error: "missingSkillFile" };
  const directory = skillEntry.name.includes("/")
    ? skillEntry.name.slice(0, skillEntry.name.lastIndexOf("/"))
    : "";
  const skillBytes = await readEntry(skillEntry);
  if ("error" in skillBytes) return { ok: false, error: skillBytes.error };
  const siblings: Manifest.SkillFile[] = [];
  for (const entry of files) {
    if (entry === skillEntry) continue;
    const slash = entry.name.lastIndexOf("/");
    const entryDirectory = slash < 0 ? "" : entry.name.slice(0, slash);
    if (entryDirectory !== directory) continue;
    const name = entry.name.slice(slash + 1);
    if (name.toLowerCase() === "skill.md") continue;
    const data = await readEntry(entry);
    if ("error" in data) return { ok: false, error: data.error };
    siblings.push({ name, content: base64Encode(data) });
  }
  return { ok: true, markdown: decoder.decode(skillBytes), files: siblings };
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
