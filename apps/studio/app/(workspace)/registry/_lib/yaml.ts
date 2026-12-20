/** Small browser-safe YAML reader for manifest import. It covers the subset our exports emit: block maps and
 * sequences, flow collections, quoted and plain scalars, comments and literal/folded block scalars. */

export class YamlError extends Error {
  override name = "YamlError";
}

type LineInfo = { indent: number; content: string; number: number };

type State = {
  lines: string[];
  pos: number;
  started: boolean;
};

function leadingSpaces(raw: string, lineNumber: number): number {
  let count = 0;
  while (count < raw.length && raw[count] === " ") count++;
  if (raw[count] === "\t") {
    throw new YamlError(
      `Line ${lineNumber}: tabs are not supported for indentation`,
    );
  }
  return count;
}

function isIgnorable(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed === "" || trimmed.startsWith("#");
}

function isSequenceItem(content: string): boolean {
  return content === "-" || content.startsWith("- ");
}

function isDocumentEnd(content: string): boolean {
  return content.trim() === "...";
}

function skipIgnorable(state: State): void {
  while (
    state.pos < state.lines.length &&
    isIgnorable(state.lines[state.pos]!)
  ) {
    state.pos++;
  }
}

function currentLine(state: State): LineInfo | undefined {
  skipIgnorable(state);
  if (state.pos >= state.lines.length) return undefined;
  const raw = state.lines[state.pos]!;
  const number = state.pos + 1;
  const content = raw.slice(leadingSpaces(raw, number));
  return { indent: raw.length - content.length, content, number };
}

function stripInlineComment(text: string): string {
  let quote: '"' | "'" | undefined;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quote === '"') {
      if (char === "\\") {
        index++;
        continue;
      }
      if (char === '"') quote = undefined;
      continue;
    }
    if (quote === "'") {
      if (char === "'" && text[index + 1] === "'") {
        index++;
        continue;
      }
      if (char === "'") quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || /\s/.test(text[index - 1]!))) {
      return text.slice(0, index);
    }
  }
  return text;
}

/** Index of the `:` that separates a mapping key from its value, ignoring quoted text and flow collections. */
function mappingColon(content: string): number {
  let quote: '"' | "'" | undefined;
  let depth = 0;
  for (let index = 0; index < content.length; index++) {
    const char = content[index]!;
    if (quote === '"') {
      if (char === "\\") {
        index++;
        continue;
      }
      if (char === '"') quote = undefined;
      continue;
    }
    if (quote === "'") {
      if (char === "'" && content[index + 1] === "'") {
        index++;
        continue;
      }
      if (char === "'") quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "{" || char === "[") depth++;
    if (char === "}" || char === "]") depth = Math.max(0, depth - 1);
    if (depth > 0) continue;
    if (
      char === ":" &&
      (index + 1 === content.length || /\s/.test(content[index + 1]!))
    ) {
      return index;
    }
  }
  return -1;
}

function parseQuotedAt(
  text: string,
  start: number,
): { value: string; end: number } {
  const quote = text[start];
  if (quote !== '"' && quote !== "'")
    throw new YamlError("Expected a quoted string");
  let value = "";
  for (let index = start + 1; index < text.length; index++) {
    const char = text[index]!;
    if (quote === "'") {
      if (char === "'") {
        if (text[index + 1] === "'") {
          value += "'";
          index++;
          continue;
        }
        return { value, end: index + 1 };
      }
      value += char;
      continue;
    }
    if (char === '"') return { value, end: index + 1 };
    if (char !== "\\") {
      value += char;
      continue;
    }
    index++;
    const escaped = text[index];
    if (escaped === undefined) break;
    switch (escaped) {
      case "n":
        value += "\n";
        break;
      case "r":
        value += "\r";
        break;
      case "t":
        value += "\t";
        break;
      case "b":
        value += "\b";
        break;
      case "f":
        value += "\f";
        break;
      case "0":
        value += "\0";
        break;
      case '"':
        value += '"';
        break;
      case "\\":
        value += "\\";
        break;
      case "/":
        value += "/";
        break;
      case "x": {
        const hex = text.slice(index + 1, index + 3);
        value += String.fromCharCode(Number.parseInt(hex, 16));
        index += 2;
        break;
      }
      case "u": {
        const hex = text.slice(index + 1, index + 5);
        value += String.fromCharCode(Number.parseInt(hex, 16));
        index += 4;
        break;
      }
      default:
        value += escaped;
    }
  }
  throw new YamlError("Unterminated quoted string");
}

function parseKey(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const parsed = parseQuotedAt(trimmed, 0);
    if (trimmed.slice(parsed.end).trim() !== "")
      throw new YamlError("Unexpected text after quoted key");
    return parsed.value;
  }
  if (trimmed === "") throw new YamlError("Empty mapping key");
  return trimmed;
}

function plainScalar(text: string): unknown {
  const value = stripInlineComment(text).trim();
  if (
    value === "" ||
    value === "null" ||
    value === "Null" ||
    value === "NULL" ||
    value === "~"
  )
    return null;
  if (value === "true" || value === "True" || value === "TRUE") return true;
  if (value === "false" || value === "False" || value === "FALSE") return false;
  if (/^[+-]?(?:0|[1-9][0-9]*)$/.test(value)) return Number(value);
  if (
    /^[+-]?(?:[0-9]+\.[0-9]+|\.[0-9]+|[0-9]+(?:\.[0-9]*)?[eE][+-]?[0-9]+)$/.test(
      value,
    )
  ) {
    return Number(value);
  }
  return value;
}

class FlowReader {
  private index = 0;

  constructor(
    private readonly text: string,
    private readonly lineNumber: number,
  ) {}

  private error(message: string): YamlError {
    return new YamlError(`Line ${this.lineNumber}: ${message}`);
  }

  private skipSpace(): void {
    while (this.index < this.text.length && /\s/.test(this.text[this.index]!))
      this.index++;
  }

  private peek(): string | undefined {
    this.skipSpace();
    return this.text[this.index];
  }

  parse(): unknown {
    const value = this.value();
    this.skipSpace();
    if (this.index < this.text.length && this.text[this.index] !== "#") {
      throw this.error("Unexpected text after flow collection");
    }
    return value;
  }

  private value(): unknown {
    const char = this.peek();
    if (char === "{") return this.object();
    if (char === "[") return this.array();
    if (char === '"' || char === "'") return this.quoted();
    return this.plain();
  }

  private quoted(): string {
    this.skipSpace();
    const parsed = parseQuotedAt(this.text, this.index);
    this.index = parsed.end;
    return parsed.value;
  }

  private plain(): unknown {
    this.skipSpace();
    const start = this.index;
    while (this.index < this.text.length) {
      const char = this.text[this.index]!;
      if (char === "," || char === "]" || char === "}") break;
      if (char === ":" && /\s/.test(this.text[this.index + 1] ?? " ")) break;
      this.index++;
    }
    const raw = this.text.slice(start, this.index).trim();
    if (raw === "") return null;
    return plainScalar(raw);
  }

  private object(): Record<string, unknown> {
    this.index++;
    const result: Record<string, unknown> = {};
    if (this.peek() === "}") {
      this.index++;
      return result;
    }
    while (true) {
      this.skipSpace();
      const keyChar = this.text[this.index];
      let key: string;
      if (keyChar === '"' || keyChar === "'") {
        key = this.quoted();
      } else {
        const start = this.index;
        while (this.index < this.text.length) {
          const char = this.text[this.index]!;
          if (char === ":") break;
          if (char === "," || char === "}" || char === "]")
            throw this.error("Expected ':' in flow mapping");
          this.index++;
        }
        key = this.text.slice(start, this.index).trim();
      }
      this.skipSpace();
      if (this.text[this.index] !== ":")
        throw this.error("Expected ':' in flow mapping");
      this.index++;
      result[key] = this.value();
      const next = this.peek();
      if (next === ",") {
        this.index++;
        if (this.peek() === "}") {
          this.index++;
          return result;
        }
        continue;
      }
      if (next === "}") {
        this.index++;
        return result;
      }
      throw this.error("Expected ',' or '}' in flow mapping");
    }
  }

  private array(): unknown[] {
    this.index++;
    const result: unknown[] = [];
    if (this.peek() === "]") {
      this.index++;
      return result;
    }
    while (true) {
      result.push(this.value());
      const next = this.peek();
      if (next === ",") {
        this.index++;
        if (this.peek() === "]") {
          this.index++;
          return result;
        }
        continue;
      }
      if (next === "]") {
        this.index++;
        return result;
      }
      throw this.error("Expected ',' or ']' in flow sequence");
    }
  }
}

function parseInline(text: string, lineNumber: number): unknown {
  const trimmed = stripInlineComment(text).trim();
  if (trimmed === "") return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return new FlowReader(trimmed, lineNumber).parse();
  }
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const parsed = parseQuotedAt(trimmed, 0);
    if (trimmed.slice(parsed.end).trim() !== "") {
      throw new YamlError(
        `Line ${lineNumber}: Unexpected text after quoted string`,
      );
    }
    return parsed.value;
  }
  return plainScalar(trimmed);
}

function blockScalarHeader(
  rest: string,
): { style: "|" | ">"; chomp: "" | "-" | "+"; indent?: number } | undefined {
  const match = /^([|>])([+-]?)([0-9]?)$/.exec(rest);
  if (match) {
    return {
      style: match[1] as "|" | ">",
      chomp: (match[2] || "") as "" | "-" | "+",
      ...(match[3] ? { indent: Number(match[3]) } : {}),
    };
  }
  const reversed = /^([|>])([0-9]?)([+-]?)$/.exec(rest);
  if (!reversed) return undefined;
  return {
    style: reversed[1] as "|" | ">",
    chomp: (reversed[3] || "") as "" | "-" | "+",
    ...(reversed[2] ? { indent: Number(reversed[2]) } : {}),
  };
}

function parseBlockScalar(
  state: State,
  header: { style: "|" | ">"; chomp: "" | "-" | "+"; indent?: number },
  parentIndent: number,
): string {
  const collected: string[] = [];
  let blockIndent =
    header.indent === undefined ? undefined : parentIndent + header.indent;
  while (state.pos < state.lines.length) {
    const raw = state.lines[state.pos]!;
    if (raw.trim() === "") {
      collected.push("");
      state.pos++;
      continue;
    }
    const indent = leadingSpaces(raw, state.pos + 1);
    if (indent <= parentIndent) break;
    if (blockIndent === undefined) blockIndent = indent;
    collected.push(raw.length >= blockIndent ? raw.slice(blockIndent) : "");
    state.pos++;
  }
  let trailingBlanks = 0;
  while (collected.at(-1) === "") {
    collected.pop();
    trailingBlanks++;
  }
  let body: string;
  if (header.style === "|") {
    body = collected.join("\n");
  } else {
    let folded = "";
    let previousBlank = true;
    for (const line of collected) {
      if (line === "") {
        folded += "\n";
        previousBlank = true;
        continue;
      }
      if (!previousBlank) folded += " ";
      folded += line;
      previousBlank = false;
    }
    body = folded;
  }
  if (header.chomp === "-") return body;
  if (header.chomp === "+")
    return (
      body + "\n" + "\n".repeat(trailingBlanks + (collected.length > 0 ? 0 : 0))
    );
  if (body === "")
    return "".repeat(0) + "\n".repeat(Math.min(trailingBlanks, 1));
  return body + "\n";
}

function readNested(state: State, parentIndent: number): unknown {
  skipIgnorable(state);
  if (state.pos >= state.lines.length) return null;
  const next = currentLine(state);
  if (!next || isDocumentEnd(next.content)) return null;
  if (next.indent > parentIndent) return parseBlock(state, next.indent);
  if (next.indent === parentIndent && isSequenceItem(next.content)) {
    return parseSequence(state, next.indent);
  }
  return null;
}

function readEntryValue(
  state: State,
  afterColon: string,
  lineNumber: number,
  parentIndent: number,
): unknown {
  const trimmed = stripInlineComment(afterColon).trim();
  if (trimmed === "") return readNested(state, parentIndent);
  const header = blockScalarHeader(trimmed);
  if (header) return parseBlockScalar(state, header, parentIndent);
  return parseInline(trimmed, lineNumber);
}

function parseMappingEntry(
  state: State,
  target: Record<string, unknown>,
  info: LineInfo,
  expectedIndent: number,
): void {
  const line = info.content;
  const colon = mappingColon(line);
  if (colon < 0)
    throw new YamlError(`Line ${info.number}: Expected 'key: value'`);
  const key = parseKey(line.slice(0, colon));
  const after = line.slice(colon + 1);
  state.pos++;
  target[key] = readEntryValue(state, after, info.number, expectedIndent);
}

function parseMapping(state: State, indent: number): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  while (true) {
    skipIgnorable(state);
    if (state.pos >= state.lines.length) break;
    const info = currentLine(state);
    if (!info || isDocumentEnd(info.content)) break;
    if (info.indent < indent) break;
    if (info.indent > indent)
      throw new YamlError(`Line ${info.number}: Unexpected indentation`);
    if (isSequenceItem(info.content)) break;
    parseMappingEntry(state, result, info, indent);
  }
  return result;
}

function parseSequenceItemMapping(
  state: State,
  rest: string,
  keyIndent: number,
  lineNumber: number,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const colon = mappingColon(rest);
  if (colon < 0)
    throw new YamlError(`Line ${lineNumber}: Expected 'key: value'`);
  const key = parseKey(rest.slice(0, colon));
  const after = rest.slice(colon + 1);
  state.pos++;
  result[key] = readEntryValue(state, after, lineNumber, keyIndent);

  while (true) {
    skipIgnorable(state);
    if (state.pos >= state.lines.length) break;
    const info = currentLine(state);
    if (!info || isDocumentEnd(info.content)) break;
    if (info.indent < keyIndent) break;
    if (info.indent > keyIndent)
      throw new YamlError(`Line ${info.number}: Unexpected indentation`);
    if (isSequenceItem(info.content)) break;
    parseMappingEntry(state, result, info, keyIndent);
  }
  return result;
}

function parseSequence(state: State, indent: number): unknown[] {
  const result: unknown[] = [];
  while (true) {
    skipIgnorable(state);
    if (state.pos >= state.lines.length) break;
    const info = currentLine(state);
    if (!info || isDocumentEnd(info.content)) break;
    if (info.indent < indent) break;
    if (info.indent > indent)
      throw new YamlError(`Line ${info.number}: Unexpected indentation`);
    if (!isSequenceItem(info.content)) break;
    const afterDash = info.content.slice(1);
    const leading = /^ */.exec(afterDash)![0];
    const rest = afterDash.slice(leading.length);
    const keyIndent = indent + 1 + leading.length;
    const trimmed = stripInlineComment(rest).trim();
    if (trimmed === "") {
      state.pos++;
      result.push(readNested(state, indent));
      continue;
    }
    const header = blockScalarHeader(trimmed);
    if (header) {
      state.pos++;
      result.push(parseBlockScalar(state, header, indent));
      continue;
    }
    if (
      mappingColon(rest) >= 0 &&
      !rest.startsWith("{") &&
      !rest.startsWith("[")
    ) {
      result.push(
        parseSequenceItemMapping(state, rest, keyIndent, info.number),
      );
      continue;
    }
    state.pos++;
    result.push(parseInline(rest, info.number));
  }
  return result;
}

function parseBlock(state: State, indent: number): unknown {
  const info = currentLine(state);
  if (!info) return undefined;
  if (isSequenceItem(info.content)) return parseSequence(state, indent);
  if (mappingColon(info.content) >= 0) return parseMapping(state, indent);
  state.pos++;
  return parseInline(info.content, info.number);
}

/** Parse one YAML document. Throws `YamlError` when the text is outside the supported subset. */
export function parseYaml(text: string): unknown {
  const raw = text.replace(/^\uFEFF/, "");
  const lines = raw.split(/\r?\n/);
  const state: State = { lines, pos: 0, started: false };
  skipIgnorable(state);
  const first = currentLine(state);
  if (!first) return undefined;
  if (first.content.trim() === "---") {
    state.pos++;
    skipIgnorable(state);
  }
  const start = currentLine(state);
  if (!start || isDocumentEnd(start.content)) return undefined;
  const value = parseBlock(state, start.indent);
  skipIgnorable(state);
  const remaining = currentLine(state);
  if (remaining && !isDocumentEnd(remaining.content)) {
    throw new YamlError(
      `Line ${remaining.number}: Unexpected content after document`,
    );
  }
  return value;
}
