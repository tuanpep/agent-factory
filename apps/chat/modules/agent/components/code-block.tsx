import { Box, Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { isValidElement, type ReactNode } from "react";

import classes from "./agent.module.css";
import { CopyAction } from "./icon-action";

/** A fenced block from an answer. Markdown passes its `code` element as the only child. */
export function CodeBlock({ children }: { children?: ReactNode }) {
  const t = useTranslations("Agent");
  const code = isValidElement<{ className?: string; children?: ReactNode }>(
    children,
  )
    ? children.props
    : undefined;
  const language = /language-(\S+)/.exec(code?.className ?? "")?.[1];
  return (
    <Box className={classes.code}>
      <Group justify="space-between" className={classes["code-header"]}>
        <Text span size="xs" c="dimmed" ff="monospace">
          {language}
        </Text>
        <CopyAction
          text={String(code?.children ?? "").replace(/\n$/, "")}
          label={t("copyCode")}
        />
      </Group>
      <pre>{children}</pre>
    </Box>
  );
}
