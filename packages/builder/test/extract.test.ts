import { expect, test } from "bun:test"

import { Extract } from "../src/extract"
import { document, type Format } from "./lib/documents"

const formats: Format[] = ["docx", "xlsx", "pptx", "odt", "ods", "odp", "rtf", "pdf", "html", "epub"]

test.each(formats)("reads the text of a %s file", async (format) => {
  const text = await Extract.text(await document(format), `policy.${format}`)
  expect(text).toContain("Economy under 6 hours.")
  expect(text).toContain("3000000 VND")
})

test("reads plain formats as they are", async () => {
  const csv = "route,cap\nDomestic,3000000 VND\n"
  expect(await Extract.text(new TextEncoder().encode(csv), "caps.CSV")).toBe(csv.trim())
  expect(await Extract.text(new TextEncoder().encode("# Rules\r\nBe brief."), "rules.md")).toBe("# Rules\nBe brief.")
})

test("refuses files it cannot read, and files without text", async () => {
  await expect(Extract.text(new Uint8Array([0, 1, 2, 3, 4]), "blob.bin")).rejects.toThrow(
    "Cannot read text from 'blob.bin'",
  )
  await expect(Extract.text(new TextEncoder().encode("  \n "), "empty.txt")).rejects.toThrow(
    "No text found in 'empty.txt'",
  )
})
