export * as Extract from "./extract"

import OfficeParser from "officeparser"
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"

/** Read as UTF-8 as they are: parsing them would only lose characters. */
const PLAIN = new Set(["txt", "text", "md", "markdown", "json", "yaml", "yml", "xml", "log", "csv", "tsv"])
/** Formats without magic bytes, so the parser must be told what they are. */
const NAMED = new Set(["html", "htm", "rtf", "tex"])
/** Documents the parser finds by their magic bytes. */
const DETECTED = new Set(["pdf", "docx", "xlsx", "pptx", "odt", "odp", "ods", "epub"])

export class Error extends globalThis.Error {
  override name = "ExtractError"
}

/** The document was read and holds no text, such as a scan without a text layer. */
export class NoText extends Error {}

/**
 * The text of an uploaded document, from its bytes and file name: Word, Excel, PowerPoint, PDF, OpenDocument, RTF,
 * HTML, EPUB and plain text formats. Scanned pages (images without a text layer) yield no text, and are refused.
 */
export async function text(bytes: Uint8Array, name: string): Promise<string> {
  return (await document(bytes, name)).text
}

/**
 * The text of a file in an imported skill folder, which may hold source code and assets: empty when it has none.
 * A file named as a document that cannot be read is still refused.
 */
export async function skillFile(bytes: Uint8Array, name: string): Promise<string> {
  const extension = extensionOf(name)
  const known = PLAIN.has(extension) || NAMED.has(extension) || DETECTED.has(extension)
  if (!known) {
    const plain = utf8(bytes)
    if (plain !== undefined) return plain.replace(/\r\n/g, "\n").trim()
  }
  return text(bytes, name).catch((cause: unknown) => {
    if (cause instanceof NoText || (!known && cause instanceof Error)) return ""
    throw cause
  })
}

/** `text`, and for a PDF also the text of each page, in order, so passages can say where they are. */
export async function document(bytes: Uint8Array, name: string): Promise<{ text: string; pages?: string[] }> {
  const extension = extensionOf(name)
  // Also by magic bytes: a PDF under another name must not reach officeparser, which would never settle.
  const pages = extension === "pdf" || (!PLAIN.has(extension) && isPdf(bytes)) ? await pdf(bytes, name) : undefined
  const extracted = pages
    ? pages.join("\n\n")
    : PLAIN.has(extension)
      ? new TextDecoder().decode(bytes)
      : await parse(bytes, extension, name)
  const trimmed = extracted.replace(/\r\n/g, "\n").trim()
  if (!trimmed) throw new NoText(`No text found in '${name}'. A scanned document needs a text layer first.`)
  return { text: trimmed, ...(pages ? { pages } : {}) }
}

function extensionOf(name: string) {
  return name.toLowerCase().split(".").at(-1) ?? ""
}

export function isPdf(bytes: Uint8Array) {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 4)) === "%PDF"
}

/** The bytes as text, when they are valid UTF-8 without NUL. */
function utf8(bytes: Uint8Array) {
  if (bytes.includes(0)) return undefined
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

/** PDF goes straight to pdf.js: officeparser's PDF path never settles under Bun. Returns one text per page. */
async function pdf(bytes: Uint8Array, name: string) {
  // pdf.js takes ownership of the buffer it is given, so it gets a copy.
  // Errors only: text extraction needs no font files, so the warnings about them are noise.
  const task = getDocument({ data: bytes.slice(), verbosity: 0 })
  const document = await task.promise.catch((cause: unknown) => {
    throw new Error(`Cannot read text from '${name}': ${cause instanceof globalThis.Error ? cause.message : cause}`)
  })
  const pages = await Promise.all(
    Array.from({ length: document.numPages }, async (_, index) => {
      const page = await document.getPage(index + 1)
      const content = await page.getTextContent()
      return content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("")
    }),
  )
  await task.destroy()
  return pages
}

async function parse(bytes: Uint8Array, extension: string, name: string) {
  const fileType = NAMED.has(extension) ? (extension === "htm" ? "html" : extension) : undefined
  const ast = await OfficeParser.parseOffice(Buffer.from(bytes), { ...(fileType ? { fileType } : {}) } as never).catch(
    (cause: unknown) => {
      const detail = cause instanceof globalThis.Error ? cause.message.replace(/^\[OfficeParser\]:\s*/, "") : ""
      throw new Error(`Cannot read text from '${name}': ${detail || "unsupported or damaged file"}`)
    },
  )
  const result = await ast.to("text", { includeImages: false } as never)
  return String(result.value)
}
