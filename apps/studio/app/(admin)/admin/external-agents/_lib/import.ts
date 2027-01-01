import { ExternalAgent } from "@xone/contracts/external-agent";

const COLUMNS = ["name", "tool", "owner", "purpose", "url", "status"];

export type Parsed =
  | { input: ExternalAgent.ImportInput }
  /** `row` is the entry that is wrong, counted from 1; absent when the whole text cannot be read. */
  | { problem: string; row?: number };

/** Comma-separated values with quoted fields, which may hold commas, quotes (doubled) and line breaks. */
function rows(text: string): string[][] {
  const found: string[][] = [[""]];
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    const row = found[found.length - 1]!;
    if (quoted) {
      if (char !== '"') row[row.length - 1] += char;
      else if (text[index + 1] === '"') row[row.length - 1] += text[++index];
      else quoted = false;
    } else if (char === '"' && row[row.length - 1] === "") quoted = true;
    else if (char === ",") row.push("");
    else if (char === "\n") found.push([""]);
    else if (char !== "\r") row[row.length - 1] += char;
  }
  return found.filter((row) => row.some((value) => value.trim() !== ""));
}

/** Empty cells are left out, so an import never blanks what was written before. */
function fromCsv(text: string): unknown[] | undefined {
  const [header, ...body] = rows(text);
  const names = header?.map((name) => name.trim().toLowerCase()) ?? [];
  if (
    !names.includes("name") ||
    !names.includes("tool") ||
    names.some((name) => !COLUMNS.includes(name))
  )
    return undefined;
  return body.map((row) =>
    Object.fromEntries(
      names.flatMap((name, index) => {
        const value = row[index]?.trim() ?? "";
        return value ? [[name, value]] : [];
      }),
    ),
  );
}

function fromJson(text: string): unknown[] | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a pasted list: a JSON array, or CSV whose first line names the columns. */
export function parseImport(text: string): Parsed {
  const trimmed = text.trim();
  const items = trimmed.startsWith("[") ? fromJson(trimmed) : fromCsv(trimmed);
  if (!items) return { problem: "format" };
  const parsed = ExternalAgent.ImportInput.safeParse({ items });
  if (parsed.success) return { input: parsed.data };
  const issue = parsed.error.issues[0]!;
  const index = issue.path[1];
  return {
    problem: [issue.path.slice(2).join("."), issue.message]
      .filter(Boolean)
      .join(": "),
    ...(typeof index === "number" ? { row: index + 1 } : {}),
  };
}
