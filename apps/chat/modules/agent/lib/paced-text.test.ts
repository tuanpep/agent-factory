// @vitest-environment node
import { describe, expect, it } from "vitest";

import { advance, closeMarkdown, splitBlocks, visibleEnd } from "./paced-text";

const shown = (text: string, position = text.length) =>
  text.slice(0, visibleEnd(text, position, true));

describe("advance", () => {
  it("spreads a burst over several frames and still catches up", () => {
    const positions = Array.from({ length: 120 }).reduce<number[]>(
      (all) => [...all, advance(all.at(-1) ?? 0, 600, 16, true)],
      [],
    );
    expect(positions[0]).toBeLessThan(60);
    expect(positions.at(-1)).toBe(600);
  });

  it("covers the same ground at any frame rate, and goes faster once the reply ended", () => {
    const twice = advance(advance(0, 1000, 8, true), 1000, 8, true);
    expect(advance(0, 1000, 16, true)).toBeCloseTo(twice);
    expect(advance(0, 1000, 16, false)).toBeGreaterThan(twice);
  });
});

describe("visibleEnd", () => {
  it("stops at whole words, but cuts text without spaces", () => {
    expect(shown("one two three", 6)).toBe("one ");
    expect(shown("one two three", 7)).toBe("one two");
    expect(shown("字".repeat(60), 40)).toBe("字".repeat(40));
    expect(shown("😀".repeat(40), 41)).toBe("😀".repeat(20));
  });

  it("holds markdown that would change shape", () => {
    expect(shown("Files:\n-")).toBe("Files:");
    expect(shown("Files:\n- one")).toBe("Files:\n- one");
    expect(shown("See [the docs](https://exa")).toBe("See ");
    expect(shown("See [the docs](https://example.com)")).toBe(
      "See [the docs](https://example.com)",
    );
    expect(shown("Text\n\n| A | B |\n| --")).toBe("Text\n");
    expect(shown("| A | B |\n| - | - |\n| 1")).toBe(
      "| A | B |\n| - | - |\n| 1",
    );
  });

  it("holds nothing back once the reply has ended", () => {
    const text = "See [the docs";
    expect(visibleEnd(text, text.length, false)).toBe(text.length);
  });
});

describe("closeMarkdown", () => {
  it.each([
    ["holds **two", "holds **two**"],
    ["holds **two files*", "holds **two files**"],
    ["holds **two files**", "holds **two files**"],
    ["holds **", "holds"],
    ["run `bun", "run `bun`"],
    ["`a ** b` and **c", "`a ** b` and **c**"],
    ["```ts\nconst a = `x", "```ts\nconst a = `x"],
  ])("%j becomes %j", (text, closed) => {
    expect(closeMarkdown(text)).toBe(closed);
  });
});

describe("splitBlocks", () => {
  const blocks = (text: string) => splitBlocks(text).map((item) => item.text);

  it("cuts between blocks and keeps every character and offset", () => {
    const text = "# One\n\n**Two**\n\n- a\n\n- b\n\n  more\n\nThree";
    expect(blocks(text)).toEqual([
      "# One\n\n",
      "**Two**\n\n- a\n\n- b\n\n  more\n\n",
      "Three",
    ]);
    for (const { start, text: block } of splitBlocks(text))
      expect(text.slice(start, start + block.length)).toBe(block);
  });

  it("keeps a fence whole, even while it is open", () => {
    expect(blocks("```ts\na\n\nb\n```\n\nEnd")).toEqual([
      "```ts\na\n\nb\n```\n\n",
      "End",
    ]);
    expect(blocks("````md\n```\n\nb")).toHaveLength(1);
  });

  it("does not cut text whose links are defined elsewhere", () => {
    expect(blocks("See [docs][1]\n\nEnd\n\n[1]: https://a.com")).toHaveLength(
      1,
    );
  });
});
