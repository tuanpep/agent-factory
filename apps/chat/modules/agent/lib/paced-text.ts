/** How long a burst takes to mostly appear: long enough to bridge the gaps between bursts. */
const LIVE_MS = 220;
/** Once the reply has ended there is nothing to bridge, so the rest appears sooner. */
const ENDED_MS = 80;
const MIN_CHARS_PER_MS = 0.08;
/** Longer runs without a space (Chinese, a hash) are cut anywhere. */
const MAX_WORD = 32;

/** Where the reveal stands after `elapsed` ms: faster the further behind it is, so it never falls far back. */
export function advance(
  position: number,
  length: number,
  elapsed: number,
  streaming: boolean,
) {
  const behind = length - position;
  const eased =
    behind * (1 - Math.exp(-elapsed / (streaming ? LIVE_MS : ENDED_MS)));
  return Math.min(
    length,
    position + Math.max(eased, elapsed * MIN_CHARS_PER_MS),
  );
}

/**
 * The last offset at or before `position` that can be shown: after a whole word, and, while more text may come,
 * before markdown that would change shape once the rest of it arrives.
 */
export function visibleEnd(text: string, position: number, streaming: boolean) {
  if (position >= text.length && !streaming) return text.length;
  const end = wordEnd(text, Math.floor(position));
  return streaming ? heldFrom(text.slice(0, end)) : end;
}

function wordEnd(text: string, position: number) {
  if (position >= text.length || /\s/u.test(text[position])) return position;
  const word = /\S*$/u.exec(
    text.slice(Math.max(0, position - MAX_WORD), position),
  );
  const length = word?.[0].length ?? 0;
  if (length < MAX_WORD) return position - length;
  // Never between the halves of a surrogate pair.
  return /[\uDC00-\uDFFF]/.test(text[position]) ? position - 1 : position;
}

function heldFrom(text: string) {
  // A marker alone on its line: "-" would turn the line above into a heading.
  const marker = /(?:^|\n)[ \t]*(?:[-*+=#>`~]+|\d+[.)]?)[ \t]*$/.exec(text);
  if (marker) return marker.index;
  // A table is plain text with pipes until its second line is complete.
  const block = text.lastIndexOf("\n\n") + 1;
  const lines = text.slice(block).trimStart().split("\n");
  if (lines[0].startsWith("|") && lines.length < 3) return block;
  // A link shows its brackets and address until it closes.
  const link = /\[[^[\]\n]{0,200}(?:\]|\]\([^()\s]{0,500})?$/.exec(text);
  return link ? link.index : text.length;
}

/** Closes bold text and inline code the reveal has not reached the end of, so their markers never show. */
export function closeMarkdown(text: string) {
  const fences = text.match(/^[ \t]*(?:```|~~~)/gm)?.length ?? 0;
  if (fences % 2 === 1) return text;
  const line = text.slice(text.lastIndexOf("\n") + 1);
  const prose = line.replace(/(`+)[^`]+\1(?!`)/g, "");
  if (prose.includes("`")) return close(text, "`");
  return (prose.match(/\*\*/g)?.length ?? 0) % 2 === 1
    ? close(text, "**")
    : text;
}

function close(text: string, marker: "`" | "**") {
  const open = text.trimEnd();
  const content = open.replace(marker === "`" ? /`+$/ : /\*+$/, "");
  // The marker was just opened, or its closing half is still arriving.
  return content === open || !/\s$/.test(content)
    ? content + marker
    : content.trimEnd();
}

/**
 * Cuts markdown into blocks that render the same on their own, so a growing answer renders only its last one again.
 * It cuts after a blank line, unless the next line could continue a list or quote, or a definition serves them all.
 */
export function splitBlocks(text: string) {
  if (/^ {0,3}\[[^\]\n]+\]:/m.test(text)) return [{ start: 0, text }];
  const starts = [0];
  let fence: string | undefined;
  let afterBlank = false;
  let offset = 0;
  for (const line of text.split("\n")) {
    const marker = /^[ \t]*(?:[-*+>]\s+|\d+[.)]\s+)*(`{3,}|~{3,})(.*)$/.exec(
      line,
    );
    if (
      !fence &&
      afterBlank &&
      offset > 0 &&
      /^(?:\*\*|[^\s\-*+\d>])/.test(line)
    )
      starts.push(offset);
    if (!fence) fence = marker?.[1];
    else if (marker?.[1].startsWith(fence) && !marker[2].trim())
      fence = undefined;
    afterBlank = !line.trim();
    offset += line.length + 1;
  }
  return starts.map((start, index) => ({
    start,
    text: text.slice(start, starts[index + 1]),
  }));
}
