"use client";

import {
  Badge,
  Button,
  Code,
  Collapse,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronRight,
  IconHandStop,
  IconX,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { prettyJson, summarizeArguments } from "../lib/format";
import { toolState, type ToolItem, type ToolState } from "../lib/run-state";
import classes from "./agent.module.css";
import { ApprovalPrompt } from "./approval-prompt";

const stateColor: Record<ToolState, string> = {
  running: "blue",
  waiting: "orange",
  done: "green",
  error: "red",
  rejected: "red",
};

/** One tool call as a single line; open it to see its arguments and result. */
export function ToolCallItem({
  item,
  onReply,
  onOpen,
}: {
  item: ToolItem;
  onOpen: (runID: string) => Promise<void>;
  onReply: (
    requestID: string,
    reply: Permission.Reply,
    message?: string,
    remember?: boolean,
  ) => Promise<void>;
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
            style={{
              flex: "none",
              transform: open ? "rotate(90deg)" : undefined,
            }}
          />
          <StateIcon state={state} />
          <Text size="sm" fw={600} ff="monospace" flex="none">
            {item.tool}
          </Text>
          <Text size="sm" c="dimmed" ff="monospace" truncate flex={1} miw={0}>
            {summarizeArguments(item.arguments)}
          </Text>
          {(permission?.state === "once" || permission?.state === "always") && (
            <Badge size="sm" color="green" variant="light" flex="none">
              {t("approved")}
            </Badge>
          )}
          {permission?.state === "reject" && (
            <Badge size="sm" color="red" variant="light" flex="none">
              {permission.timedOut ? t("timedOut") : t("rejected")}
            </Badge>
          )}
          {item.durationMs !== undefined && (
            <Text size="xs" c="dimmed" flex="none">
              {t("duration", { ms: item.durationMs })}
            </Text>
          )}
        </Group>
      </UnstyledButton>

      {state === "running" && item.progress && (
        <Text size="xs" c="dimmed" px="sm" pb="xs" truncate>
          {item.progress}
        </Text>
      )}

      {item.hooks.map((hook, index) => (
        <Text key={index} size="xs" c="dimmed" px="sm" pb="xs">
          {t("hookApplied", {
            hook: hook.hook,
            action: t(`hookAction.${hook.action}`),
          })}
          {hook.message ? `: ${hook.message}` : ""}
        </Text>
      ))}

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
          <Button
            size="compact-xs"
            variant="subtle"
            onClick={() => void onOpen(child.childRunID)}
          >
            {t("openRun")}
          </Button>
        </Group>
      )}

      {permission?.state === "reject" && permission.message && (
        <Text size="xs" c="dimmed" px="sm" pb="xs">
          {permission.message}
        </Text>
      )}

      {permission?.state === "pending" && (
        <ApprovalPrompt
          tool={item.tool}
          request={permission.request}
          onReply={onReply}
        />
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

function StateIcon({ state }: { state: ToolState }) {
  const t = useTranslations("Agent.toolState");
  const label = t(state);
  const color = `var(--mantine-color-${stateColor[state]}-filled)`;
  const props = {
    size: 14,
    color,
    "aria-label": label,
    style: { flex: "none" },
  };

  if (state === "running") return <Loader size={12} aria-label={label} />;
  if (state === "waiting") return <IconHandStop {...props} />;
  if (state === "error") return <IconAlertTriangle {...props} />;
  if (state === "rejected") return <IconX {...props} />;
  return <IconCheck {...props} />;
}
