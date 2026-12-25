export * as Ocr from "./ocr"

/**
 * A service that reads a document the way a person sees it: text in scanned pages, and tables kept as tables. Adapters
 * sit in `./ocr/`.
 */
export interface Port {
  /** The Markdown of each page, in order. A page without any content is an empty string. */
  convert(file: { name: string; bytes: Uint8Array }, signal: AbortSignal): Promise<string[]>
}
