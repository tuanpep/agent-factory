export * as DoclingOcr from "./docling"

import { HttpRequest } from "@xone/tools/http-request"
import { z } from "zod"

import type { Ocr } from "../ocr"

export interface Options {
  /** The full convert endpoint, such as `http://docling:5001/v1/convert/source`. */
  url: string
  /** Read before each call, so a rotated key applies at once. Sent as `X-Api-Key` to the URL's host only. */
  apiKey?: () => Promise<string>
  approvedInternalHosts: readonly string[]
  gate?: (url: URL) => void
  timeoutMs: number
}

const Reply = z.object({
  status: z.string(),
  document: z.object({ md_content: z.string().nullish() }),
})

const PAGE_BREAK = "<!-- xone-page-break -->"
const MAX_REPLY_BYTES = 32 * 1024 * 1024

/**
 * docling-serve's synchronous conversion. It goes through the shared transport, so Egress inspects and pins the
 * destination; a redirect is refused, since it would send the document somewhere else.
 */
export function create(options: Options): Ocr.Port {
  return {
    async convert(file, signal) {
      const url = new URL(options.url)
      const apiKey = await options.apiKey?.()
      const response = await HttpRequest.send({
        url,
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          options: {
            to_formats: ["md"],
            image_export_mode: "placeholder",
            md_page_break_placeholder: PAGE_BREAK,
          },
          sources: [{ kind: "file", filename: file.name, base64_string: Buffer.from(file.bytes).toString("base64") }],
        }),
        auth: apiKey
          ? [
              {
                hosts: [url.host],
                scheme: url.protocol === "https:" ? "https" : "http",
                in: "header",
                name: "x-api-key",
                value: apiKey,
              },
            ]
          : [],
        policy: {
          allowHosts: [url.hostname],
          approvedInternalHosts: options.approvedInternalHosts,
          gate: options.gate,
        },
        signal,
        timeoutMs: options.timeoutMs,
        maxBytes: MAX_REPLY_BYTES,
        maxRedirects: 0,
        overflow: "error",
      })
      const { status, document } = Reply.parse(JSON.parse(response.body))
      // A partial result would pass for the whole document.
      if (status !== "success") throw new Error(`The OCR service answered with status '${status}'`)
      return (document.md_content ?? "").split(PAGE_BREAK).map((page) => page.replaceAll("<!-- image -->", "").trim())
    },
  }
}
