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

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflate(
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  }).pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An export's files as a zip that archivers and `readPluginZip` open. An entry is deflated when that is smaller. */
export async function writePluginZip(
  files: AgentPlugin.Upload["files"],
): Promise<Blob> {
  const encoder = new TextEncoder();
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = Uint8Array.from(atob(file.content), (char) =>
      char.charCodeAt(0),
    );
    const deflated = await deflate(data);
    const method = deflated.length < data.length ? 8 : 0;
    const body = method === 8 ? deflated : data;
    // The fields the local header and the directory record share, from "version needed" to "extra length".
    const shared = new Uint8Array(26);
    const fields = new DataView(shared.buffer);
    fields.setUint16(0, 20, true);
    fields.setUint16(2, 0x0800, true); // UTF-8 names
    fields.setUint16(4, method, true);
    fields.setUint16(8, 0x21, true); // 1980-01-01, the earliest DOS date
    fields.setUint32(10, crc32(data), true);
    fields.setUint32(14, body.length, true);
    fields.setUint32(18, data.length, true);
    fields.setUint16(22, name.length, true);

    const head = new Uint8Array(30);
    new DataView(head.buffer).setUint32(0, 0x04034b50, true);
    head.set(shared, 4);
    const record = new Uint8Array(46);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    record.set(shared, 6);
    view.setUint32(42, offset, true);

    local.push(head, name, body);
    central.push(record, name);
    offset += head.length + name.length + body.length;
    directorySize += record.length + name.length;
  }
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, directorySize, true);
  view.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], { type: "application/zip" });
}
