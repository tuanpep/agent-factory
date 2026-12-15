import OfficeParser from "officeparser"

/** The policy every generated document holds. */
export const POLICY =
  "# Travel policy\n\nEconomy under 6 hours.\n\n| Route | Cap |\n|---|---|\n| Domestic | 3000000 VND |\n"

export type Format = "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "rtf" | "pdf" | "html" | "epub"

/** A real document of the format, generated from `POLICY`, so the tests need no binary fixtures. */
export async function document(format: Format): Promise<Uint8Array<ArrayBuffer>> {
  if (format === "pdf") return pdf(["Travel policy", "Economy under 6 hours.", "Domestic cap: 3000000 VND"])
  const ast = await OfficeParser.parseOffice(Buffer.from(POLICY), { fileType: "md" } as never)
  const result = await ast.to(format as never)
  const value: unknown = result.value
  return typeof value === "string"
    ? new TextEncoder().encode(value)
    : new Uint8Array(value instanceof Uint8Array ? value : await new Response(value as Blob).arrayBuffer())
}

/** A one-page PDF with a text layer, written by hand: the parser's PDF writer needs a browser or another package. */
function pdf(lines: string[]) {
  const text = lines.map((line, index) => `BT /F1 12 Tf 72 ${720 - index * 20} Td (${line}) Tj ET`).join("\n")
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  const body = objects.reduce(
    (out, object, index) => ({
      text: `${out.text}${index + 1} 0 obj\n${object}\nendobj\n`,
      offsets: [...out.offsets, out.text.length],
    }),
    { text: "%PDF-1.4\n", offsets: [] as number[] },
  )
  const xref = [
    `xref\n0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...body.offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
  ].join("\n")
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.text.length}\n%%EOF\n`
  return new TextEncoder().encode(`${body.text}${xref}\n${trailer}`)
}
