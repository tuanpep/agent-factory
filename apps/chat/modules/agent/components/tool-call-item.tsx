"use client";

import {
  Code,
  Collapse,
  Group,
  Paper,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { IconArrowRight, IconChevronRight } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { prettyJson, summarizeArguments } from "../lib/format";
import { toolState, type ToolItem } from "../lib/run-state";
import classes from "./agent.module.css";
import { IconAction } from "./icon-action";
import { DecisionMark, Duration, StateIcon, ToolIcon } from "./tool-marks";

/** One tool call as a single line; open it to see its arguments and result. */
export function ToolCallItem({
  item,
  onOpen,
}: {
  item: ToolItem;
  onOpen: (runID: string) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const detailsID = useId();
  const [open, setOpen] = useState(false);
  const state = toolState(item);
  const permission = item.permission;
  const child = item.subagent;

  return (
    <Paper withBorder radius="md">
      <UnstyledButton
        className={classes["tool-header"]}
        aria-expanded={open}
        aria-controls={detailsID}
        onClick={() => setOpen(!open)}
      >
        <Group gap="xs" wrap="nowrap">
          <IconChevronRight
            size={14}
            aria-hidden
            className={classes.chevron}
            data-open={open || undefined}
          />
          <StateIcon state={state} />
          <ToolIcon tool={item.tool} />
          <Text size="sm" fw={600} ff="monospace" flex="none">
            {item.tool}
          </Text>
          <Text size="sm" c="dimmed" ff="monospace" truncate flex={1} miw={0}>
            {summarizeArguments(item.arguments)}
          </Text>
          <DecisionMark permission={permission} />
          <Duration ms={item.durationMs} />
        </Group>
      </UnstyledButton>

      {child && (
        <Group gap="xs" px="sm" pb="xs">
          <Text size="xs" c="dimmed">
            {child.status
              ? t("subagentFinished", {
                  agent: child.agent,
                  status: t(`status.${child.status}`),
                  tokens: child.usage?.total ?? 0,
                })
              : t("subagentRunning", { agent: child.agent })}
          </Text>
          <IconAction
            label={t("openRun")}
            onClick={() => void onOpen(child.childRunID)}
          >
            <IconArrowRight size={16} aria-hidden />
          </IconAction>
        </Group>
      )}

      {permission?.state === "reject" && permission.message && (
        <Text size="xs" c="dimmed" px="sm" pb="xs">
          {permission.message}
        </Text>
      )}
      {permission?.state !== "pending" &&
        permission?.state !== "unanswered" &&
        permission?.edit && (
          <Text size="xs" c="dimmed" px="sm" pb="xs">
            {t("argumentsEdited")}: {prettyJson(permission.edit.edited)}
          </Text>
        )}

      <Collapse expanded={open} id={detailsID}>
        <Stack gap="xs" px="sm" pb="sm">
          <Text size="xs" c="dimmed" fw={500}>
            {t("arguments")}
          </Text>
          <Code block>{prettyJson(item.arguments)}</Code>
          {item.output !== undefined && (
            <>
              <Text size="xs" c="dimmed" fw={500}>
                {t("output")}
              </Text>
              <Code
                block
                c={item.isError ? "red" : undefined}
                mah={260}
                style={{ overflow: "auto" }}
              >
                {prettyJson(item.output)}
              </Code>
            </>
          )}
        </Stack>
      </Collapse>
    </Paper>
  );
}
