export * as Extract from "./extract"

import OfficeParser from "officeparser"
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"

/** Read as UTF-8 as they are: parsing them would only lose characters. */
const PLAIN = new Set(["txt", "text", "md", "markdown", "json", "yaml", "yml", "xml", "log", "csv", "tsv"])
/** Formats without magic bytes, so the parser must be told what they are. */
const NAMED = new Set(["html", "htm", "rtf", "tex"])

export class Error extends globalThis.Error {
  override name = "ExtractError"
}

/**
 * The text of an uploaded document, from its bytes and file name: Word, Excel, PowerPoint, PDF, OpenDocument, RTF,
 * HTML, EPUB and plain text formats. Scanned pages (images without a text layer) yield no text, and are refused.
 */
export async function text(bytes: Uint8Array, name: string): Promise<string> {
  const extension = name.toLowerCase().split(".").at(-1) ?? ""
  const extracted = PLAIN.has(extension)
    ? new TextDecoder().decode(bytes)
    : extension === "pdf"
      ? await pdf(bytes, name)
      : await parse(bytes, extension, name)
  const trimmed = extracted.replace(/\r\n/g, "\n").trim()
  if (!trimmed) throw new Error(`No text found in '${name}'. A scanned document needs a text layer first.`)
  return trimmed
}

/** PDF goes straight to pdf.js: officeparser's PDF path never settles under Bun. Pages are separated by a blank line. */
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
  return pages.join("\n\n")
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
