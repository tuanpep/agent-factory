"use client";

import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Code,
  Collapse,
  Divider,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  ThemeIcon,
} from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import {
  IconChevronDown,
  IconChevronUp,
  IconPlayerStop,
  IconRobot,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { pendingApprovals, type RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { RunTrace } from "./run-trace";

const statusColor: Record<RunView["status"], string> = {
  running: "blue",
  completed: "green",
  max_steps: "orange",
  looped: "orange",
  budget_exceeded: "orange",
  aborted: "gray",
  failed: "red",
  interrupted: "gray",
};

/** One task: what the user asked, the steps the agent took, and its answer. */
export function RunCard({
  run,
  onReply,
  onCancel,
  onOpen,
}: {
  run: RunView;
  onOpen: (runID: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onReply: (
    requestID: string,
    reply: Permission.Reply,
    message?: string,
    remember?: boolean,
  ) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const traceID = useId();
  const running = run.status === "running";
  const waiting = pendingApprovals(run) > 0;
  // Steps stay open while the run works and fold away once it finishes, unless the user chose.
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const showTrace = waiting || (expanded ?? running);

  return (
    <Card
      id={`run-${run.runID}`}
      className={waiting ? classes.waiting : undefined}
    >
      <Stack gap="sm">
        <Group align="start" gap="sm" wrap="nowrap">
          <Avatar name={t("you")} color="initials" size={28} />
          {/* Text nodes only: model and file content never becomes HTML. */}
          <Text size="sm" fw={500} flex={1} className={classes.text}>
            {run.task}
          </Text>
          <Badge variant="outline" color="gray" flex="none">
            {run.agent}
          </Badge>
          <Badge color={statusColor[run.status]} variant="light" flex="none">
            {waiting ? t("waiting") : t(`status.${run.status}`)}
          </Badge>
        </Group>

        {run.trace.length > 0 && (
          <>
            <Divider
              labelPosition="left"
              label={
                <Button
                  variant="subtle"
                  color="gray"
                  size="compact-xs"
                  rightSection={
                    showTrace ? (
                      <IconChevronUp size={12} aria-hidden />
                    ) : (
                      <IconChevronDown size={12} aria-hidden />
                    )
                  }
                  aria-expanded={showTrace}
                  aria-controls={traceID}
                  disabled={waiting}
                  onClick={() => setExpanded(!showTrace)}
                >
                  {t("activity", { count: run.trace.length })}
                </Button>
              }
            />
            <Collapse expanded={showTrace} id={traceID}>
              <RunTrace trace={run.trace} onReply={onReply} onOpen={onOpen} />
            </Collapse>
          </>
        )}

        {running && run.typing && (
          <Text size="sm" c="dimmed" className={classes.text}>
            {run.typing.text}
          </Text>
        )}

        {running && !waiting && (
          <Group gap="xs">
            <Loader size="xs" type="dots" />
            <Text size="sm" c="dimmed">
              {t("working")}
            </Text>
          </Group>
        )}

        {run.error && (
          <Alert color="red" title={t("errorTitle")}>
            {run.error}
          </Alert>
        )}

        {run.answer !== null && (
          <Group align="start" gap="sm" wrap="nowrap">
            <ThemeIcon size={28} radius="xl" variant="light">
              <IconRobot size={16} aria-hidden />
            </ThemeIcon>
            <Paper p="sm" flex={1} className={classes.answer}>
              <Text size="sm" className={classes.text}>
                {run.answer}
              </Text>
            </Paper>
          </Group>
        )}

        {run.output !== undefined && (
          <Stack gap={4}>
            <Text size="xs" c="dimmed" fw={500}>
              {t("typedOutput")}
            </Text>
            <Code block mah={320} style={{ overflow: "auto" }}>
              {JSON.stringify(run.output, null, 2)}
            </Code>
          </Stack>
        )}

        <Group gap="xs" justify="space-between">
          <Text size="xs" c="dimmed">
            {t("stats", {
              steps: run.steps,
              tools: run.toolCalls,
              errors: run.toolErrors,
              tokens: run.usage?.total ?? 0,
            })}
          </Text>
          {running && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              leftSection={<IconPlayerStop size={12} aria-hidden />}
              onClick={() => void onCancel()}
            >
              {t("stop")}
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}
