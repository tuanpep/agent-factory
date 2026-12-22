"use client";

import { Anchor, Box, Typography } from "@mantine/core";
import { memo, useCallback, useEffect, useState } from "react";
import Markdown, { type AllowElement, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { closeMarkdown, splitBlocks } from "../lib/paced-text";
import { usePacedText } from "../lib/use-paced-text";
import classes from "./agent.module.css";
import { CodeBlock } from "./code-block";

const components: Components = {
  // An unsafe URL should be plain text, not a focusable or navigable link.
  a: ({ href, children }) =>
    href ? (
      <Anchor
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        c="var(--chat-accent)"
        underline="always"
      >
        {children}
      </Anchor>
    ) : (
      <>{children}</>
    ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  span: ({ node }) => (
    <>
      {node?.children.map((part) => {
        if (part.type === "text") return part.value;
        if (part.type !== "element") return null;
        const word = part.children[0];
        const id = part.properties.dataStreamWord;
        if (word?.type !== "text" || typeof id !== "string") return null;
        return (
          <StreamWord key={id} fresh={part.properties.fresh === true} id={id}>
            {word.value}
          </StreamWord>
        );
      })}
    </>
  ),
  table: ({ children }) => (
    <Box className={classes["answer-table"]}>
      <table>{children}</table>
    </Box>
  ),
};

function externalLink(url: string) {
  if (!/^https:\/\/[^/\s?#\\]/i.test(url) || /[\s\\]/.test(url)) return;
  try {
    const parsed = new URL(url);
    if (!parsed.username && !parsed.password) return parsed.href;
  } catch {
    // Malformed destinations are rendered as text.
  }
}

/** Memoized: while one answer streams, the finished ones above it are not parsed again. */
export const AgentAnswer = memo(function AgentAnswer({
  answer: received,
  streaming: receiving = false,
}: {
  answer: string;
  streaming?: boolean;
}) {
  const { text: answer, streaming } = usePacedText(received, receiving);
  // RunCard mounts this empty before new text arrives. Text present at mount
  // belongs to an already-buffered reply and should not fade again.
  const [fade, setFade] = useState({
    answer,
    streaming,
    fresh: answer.length,
    settled: answer.length,
    pending: new Array<number>(),
  });
  if (fade.answer !== answer || fade.streaming !== streaming) {
    const append =
      streaming && fade.streaming && answer.startsWith(fade.answer);
    setFade({
      answer,
      streaming,
      fresh: append ? fade.answer.length : answer.length,
      settled: append ? fade.settled : answer.length,
      pending: append ? [...fade.pending, answer.length] : [],
    });
  }
  const { fresh, settled, pending } = fade;
  const settle = useCallback((end: number) => {
    setFade((current) =>
      current.pending.includes(end)
        ? {
            ...current,
            settled: end,
            pending: current.pending.filter((offset) => offset > end),
          }
        : current,
    );
  }, []);

  if (!answer) return null;

  return (
    <Typography
      className={classes.answer}
      data-streaming={streaming || undefined}
    >
      {pending.map((end) => (
        <FadeCleanup key={end} end={end} settle={settle} />
      ))}
      {splitBlocks(answer).map(({ start, text }, index, blocks) => (
        <AnswerBlock
          key={start}
          text={text}
          growing={streaming && index === blocks.length - 1}
          // Equal for every settled block, so it does not render again.
          settled={
            streaming ? clamp(settled - start, text.length) : text.length
          }
          fresh={streaming ? clamp(fresh - start, text.length) : text.length}
        />
      ))}
    </Typography>
  );
});

function clamp(offset: number, length: number) {
  return Math.min(length, Math.max(0, offset));
}

export function MarkdownDocument({ text }: { text: string }) {
  return (
    <Typography className={classes.answer}>
      <AnswerBlock
        text={text}
        growing={false}
        settled={text.length}
        fresh={0}
      />
    </Typography>
  );
}

const AnswerBlock = memo(function AnswerBlock({
  text,
  growing,
  settled,
  fresh,
}: {
  text: string;
  growing: boolean;
  settled: number;
  fresh: number;
}) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={
        settled < text.length ? [[fadeWords, text, settled, fresh]] : undefined
      }
      skipHtml
      disallowedElements={["img"]}
      urlTransform={externalLink}
      components={components}
    >
      {growing ? closeMarkdown(text) : text}
    </Markdown>
  );
});

function FadeCleanup({
  end,
  settle,
}: {
  end: number;
  settle: (end: number) => void;
}) {
  useEffect(() => {
    // Retire wrappers after the 160ms fade, with a frame of headroom.
    const timer = setTimeout(() => settle(end), 200);
    return () => clearTimeout(timer);
  }, [end, settle]);
  return null;
}

type Parent = NonNullable<Parameters<AllowElement>[2]>;
type WordContent = Extract<
  Parent["children"][number],
  { type: "text" | "element" }
>;

function StreamWord({
  children,
  fresh: initiallyFading,
  id,
}: {
  children: string;
  fresh: boolean;
  id: string;
}) {
  // If Markdown reparses an old word into a new parent, don't start it over.
  const [fading, setFading] = useState(initiallyFading);
  return fading ? (
    <span
      className={classes["stream-word"]}
      data-stream-word={id}
      onAnimationEnd={() => setFading(false)}
    >
      {children}
    </span>
  ) : (
    children
  );
}

function fadeWords(answer: string, settled: number, fresh: number) {
  return function markNewWords(parent: Parent) {
    for (let index = 0; index < parent.children.length; index++) {
      const node = parent.children[index];
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      // Generated wrappers (for example table sections) may not have offsets,
      // even though the text inside them does.
      if (
        node.type === "element" &&
        (end === undefined || end > settled) &&
        node.tagName !== "pre" &&
        node.tagName !== "code"
      ) {
        markNewWords(node);
      }
      if (
        node.type !== "text" ||
        start === undefined ||
        end === undefined ||
        !/\S/u.test(node.value)
      )
        continue;

      const from =
        start >= settled
          ? 0
          : end <= settled
            ? node.value.length
            : freshTextOffset(node.value, answer, start, settled, end);
      const newFrom =
        start >= fresh
          ? 0
          : end <= fresh
            ? node.value.length
            : freshTextOffset(node.value, answer, start, fresh, end);
      const parts: WordContent[] = [];
      let cursor = 0;
      for (const match of node.value.slice(from).matchAll(/\S+/gu)) {
        const word = match[0];
        const offset = from + match.index;
        // An appended fragment of a word that was already visible stays plain.
        if (offset > 0 && /\S/u.test(node.value[offset - 1])) continue;
        if (offset > cursor)
          parts.push({ type: "text", value: node.value.slice(cursor, offset) });
        parts.push({
          type: "element",
          tagName: "span",
          properties: {
            dataStreamWord: `${start}:${offset}`,
            fresh: offset >= newFrom,
          },
          children: [{ type: "text", value: word }],
        });
        cursor = offset + word.length;
      }
      if (cursor < node.value.length)
        parts.push({ type: "text", value: node.value.slice(cursor) });
      // Keep sibling text slots stable even when an earlier run settles. The
      // slot renders as a Fragment, so plain text doesn't gain a DOM wrapper.
      parent.children[index] = {
        type: "element",
        tagName: "span",
        properties: {},
        children: parts,
      };
    }
  };
}

function freshTextOffset(
  value: string,
  source: string,
  start: number,
  boundary: number,
  end: number,
) {
  // Entities, escapes and indentation can make source and rendered lengths
  // differ. If the prefix isn't literal, fade only a suffix we can match.
  const prefix = source.slice(start, boundary);
  if (value.startsWith(prefix)) return prefix.length;
  let length = 0;
  while (
    length < end - boundary &&
    length < value.length &&
    source[end - 1 - length] === value[value.length - 1 - length]
  ) {
    length++;
  }
  return value.length - length;
}
