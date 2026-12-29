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

test("reads skill source files as text, and takes assets without text", async () => {
  const encode = (text: string) => new TextEncoder().encode(text)
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
  for (const name of ["scripts/run.py", "a.sh", "a.js", "a.ts", "Makefile"])
    expect(await Extract.skillFile(encode("echo hi\r\n"), name)).toBe("echo hi")
  expect(await Extract.skillFile(png, "assets/logo.png")).toBe("")
  expect(await Extract.skillFile(new Uint8Array([0xff, 0xfe, 0x41]), "data.bin")).toBe("")
  expect(await Extract.skillFile(new Uint8Array(), "scripts/__init__.py")).toBe("")
  expect(await Extract.skillFile(encode("  "), "empty.md")).toBe("")
  expect(await Extract.skillFile(await document("docx"), "policy")).toContain("Economy under 6 hours.")
  expect(await Extract.skillFile(await document("pdf"), "policy.pdf")).toContain("Economy under 6 hours.")
  await expect(Extract.skillFile(encode("%%%"), "scan.pdf")).rejects.toThrow("Cannot read text from 'scan.pdf'")
  // Uploads elsewhere keep refusing what has no text.
  await expect(Extract.text(png, "logo.png")).rejects.toThrow("Cannot read text from 'logo.png'")
})
