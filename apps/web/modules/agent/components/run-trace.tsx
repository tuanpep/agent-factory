"use client";

import { Divider, Group, Stack, Text } from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import {
  IconArrowsMinimize,
  IconCoin,
  IconPlugConnected,
  IconBulb,
  IconRefresh,
  IconRepeat,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import type { TraceItem } from "../lib/run-state";
import classes from "./agent.module.css";
import { ToolCallItem } from "./tool-call-item";

/** The agent's steps in order: its plans, tool calls and context compactions. */
export function RunTrace({
  trace,
  onReply,
  onOpen,
}: {
  trace: TraceItem[];
  onOpen: (runID: string) => Promise<void>;
  onReply: (
    requestID: string,
    reply: Permission.Reply,
    message?: string,
    remember?: boolean,
  ) => Promise<void>;
}) {
  const t = useTranslations("Agent");

  return (
    <Stack gap="xs">
      {trace.map((item, index) => {
        if (item.kind === "thought")
          return (
            <Group
              key={`thought-${index}`}
              gap="xs"
              align="start"
              wrap="nowrap"
            >
              <IconBulb
                size={16}
                aria-label={t("step", { step: item.step })}
                color="var(--mantine-color-dimmed)"
                style={{ flex: "none", marginTop: 2 }}
              />
              <Text size="sm" c="dimmed" className={classes.text}>
                {item.text}
              </Text>
            </Group>
          );
        if (item.kind === "compacted")
          return (
            <Divider
              key={`compacted-${index}`}
              variant="dashed"
              label={
                <Group gap={4}>
                  <IconArrowsMinimize size={12} aria-hidden />
                  {t("compacted", { count: item.removedMessages })}
                </Group>
              }
            />
          );
        if (item.kind === "retried")
          return (
            <Group key={`retried-${index}`} gap="xs" wrap="nowrap">
              <IconRefresh
                size={14}
                aria-hidden
                color="var(--mantine-color-orange-filled)"
              />
              <Text size="xs" c="dimmed" title={item.message}>
                {t("retried", { reason: item.reason, attempt: item.attempt })}
              </Text>
            </Group>
          );
        if (item.kind === "loop")
          return (
            <Group key={`loop-${index}`} gap="xs" wrap="nowrap">
              <IconRepeat
                size={14}
                aria-hidden
                color="var(--mantine-color-orange-filled)"
              />
              <Text size="xs" c="dimmed">
                {t(item.action === "nudged" ? "loopNudged" : "loopStopped", {
                  repeats: item.repeats,
                })}
              </Text>
            </Group>
          );
        if (item.kind === "hook")
          return (
            <Group key={`hook-${index}`} gap="xs" wrap="nowrap">
              <IconPlugConnected
                size={14}
                aria-hidden
                color="var(--mantine-color-orange-filled)"
              />
              <Text size="xs" c="dimmed">
                {t("hookApplied", {
                  hook: item.hook,
                  action: t(`hookAction.${item.action}`),
                })}
                {item.message ? `: ${item.message}` : ""}
              </Text>
            </Group>
          );
        if (item.kind === "budget")
          return (
            <Group key={`budget-${index}`} gap="xs" wrap="nowrap">
              <IconCoin
                size={14}
                aria-hidden
                color="var(--mantine-color-red-filled)"
              />
              <Text size="xs" c="dimmed">
                {t("budgetExceeded", {
                  limit: t(`budgetLimit.${item.limit}`),
                  used: item.used,
                  max: item.max,
                })}
              </Text>
            </Group>
          );
        return (
          <ToolCallItem
            key={item.callID}
            item={item}
            onReply={onReply}
            onOpen={onOpen}
          />
        );
      })}
    </Stack>
  );
}
