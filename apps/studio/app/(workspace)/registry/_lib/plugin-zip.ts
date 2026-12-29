import { AgentPlugin } from "@xone/contracts/agent-plugin";

/** Why a zip is refused before anything is sent. A key under `Registry.plugin.zipErrors`. */
export type PluginZipError =
  | "invalidZip"
  | "unsupportedZip"
  | "tooLarge"
  | "tooManyFiles"
  | "link"
  | "unsafePath"
  | "duplicatePath"
  | "empty";

export type PluginZip =
  | { ok: true; files: AgentPlugin.Upload["files"] }
  | { ok: false; error: PluginZipError; path?: string };

type Limits = { bytes: number; files: number };

const LIMITS: Limits = {
  bytes: AgentPlugin.MAX_PACKAGE_BYTES,
  files: AgentPlugin.MAX_ENTRIES,
};

class Refused extends Error {
  constructor(
    readonly code: PluginZipError,
    readonly path?: string,
  ) {
    super(code);
  }
}

type Entry = {
  path: string;
  method: number;
  compressedSize: number;
  localOffset: number;
};

/**
 * The regular files of a plugin zip as an upload's file list, with a single wrapping folder removed. The archive is
 * untrusted: sizes it declares are not believed, so the size limit is enforced on what actually inflates.
 */
export async function readPluginZip(
  archive: Blob,
  limits: Limits = LIMITS,
): Promise<PluginZip> {
  try {
    // A zip larger than what it may expand to is not worth reading into memory.
    if (archive.size > limits.bytes) throw new Refused("tooLarge");
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const entries = directory(bytes, limits);
    let budget = limits.bytes;
    const read: { path: string; content: Uint8Array }[] = [];
    for (const entry of entries) {
      const content = await contentOf(bytes, entry, budget);
      budget -= content.byteLength;
      read.push({ path: entry.path, content });
    }
    const top = read[0]!.path.split("/")[0]!;
    const wrapped =
      read.some((file) => file.path === `${top}/plugin.json`) &&
      read.every((file) => file.path.startsWith(`${top}/`));
    return {
      ok: true,
      files: read.map((file) => ({
        path: wrapped ? file.path.slice(top.length + 1) : file.path,
        content: base64(file.content),
      })),
    };
  } catch (cause) {
    if (!(cause instanceof Refused))
      return { ok: false, error: "invalidZip" as const };
    return {
      ok: false,
      error: cause.code,
      ...(cause.path === undefined ? {} : { path: cause.path }),
    };
  }
}

/** The central directory's regular files, each checked. Out-of-range reads throw and count as an invalid zip. */
function directory(bytes: Uint8Array, limits: Limits): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first) throw new Refused("invalidZip");
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  // ZIP64
  if (count === 0xffff || cursor === 0xffffffff)
    throw new Refused("unsupportedZip");

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: Entry[] = [];
  const seen = new Set<string>();
  let compressed = 0;
  for (let index = 0; index < count; index++) {
    if (view.getUint32(cursor, true) !== 0x02014b50)
      throw new Refused("invalidZip");
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const type = (view.getUint32(cursor + 38, true) >>> 16) & 0xf000;
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength),
    );
    cursor +=
      46 +
      nameLength +
      view.getUint16(cursor + 30, true) +
      view.getUint16(cursor + 32, true);

    // Anything but a plain file or folder: a symlink, device or pipe.
    if (type !== 0 && type !== 0x8000 && type !== 0x4000)
      throw new Refused("link", name);
    const isFolder = name.endsWith("/");
    const path = isFolder ? name.slice(0, -1) : name;
    if (
      path.length > 500 ||
      /^[a-z]:|[\u0000-\u001f\u007f]/i.test(path) ||
      AgentPlugin.segments(path)?.join("/") !== path ||
      path === ""
    )
      throw new Refused("unsafePath", name);
    // What archivers add that is not part of the package.
    if (isFolder || /^__MACOSX\/|(^|\/)\.DS_Store$/.test(path)) continue;
    if (flags & 1 || (method !== 0 && method !== 8))
      throw new Refused("unsupportedZip", path);
    if (seen.has(path.toLowerCase())) throw new Refused("duplicatePath", path);
    seen.add(path.toLowerCase());
    // Entries may not share data, or a small zip could make us inflate it once for each.
    compressed += compressedSize;
    if (compressed > bytes.length) throw new Refused("invalidZip");
    entries.push({ path, method, compressedSize, localOffset });
    if (entries.length > limits.files) throw new Refused("tooManyFiles");
  }
  if (entries.length === 0) throw new Refused("empty");
  return entries;
}

async function contentOf(
  bytes: Uint8Array,
  entry: Entry,
  budget: number,
): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localOffset;
  if (view.getUint32(at, true) !== 0x04034b50) throw new Refused("invalidZip");
  const start =
    at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  if (start + entry.compressedSize > bytes.length)
    throw new Refused("invalidZip");
  const raw = bytes.slice(start, start + entry.compressedSize);
  if (entry.method === 0) {
    if (raw.byteLength > budget) throw new Refused("tooLarge");
    return raw;
  }
  const reader = new Blob([raw])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > budget) {
      await reader.cancel().catch(() => undefined);
      throw new Refused("tooLarge");
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

function base64(bytes: Uint8Array): string {
  // A multiple of 3, so the encoded pieces join without padding between them.
  const size = 0x6000;
  return Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
    btoa(
      String.fromCharCode(...bytes.subarray(index * size, (index + 1) * size)),
    ),
  ).join("");
}
