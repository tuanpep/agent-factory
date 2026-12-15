import { Anchor, Box, Typography } from "@mantine/core";
import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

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
  answer,
  streaming = false,
}: {
  answer: string;
  streaming?: boolean;
}) {
  return (
    <Typography
      className={classes.answer}
      data-streaming={streaming || undefined}
    >
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={["img"]}
        urlTransform={externalLink}
        components={components}
      >
        {answer}
      </Markdown>
    </Typography>
  );
});
