"use client";

import {
  Box,
  Collapse,
  Group,
  Loader,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconChevronRight,
  IconListDetails,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { summarizeArguments } from "../lib/format";
import { toolState, type RunView, type ToolItem } from "../lib/run-state";
import classes from "./agent.module.css";
import { TraceNote } from "./run-trace";
import { DecisionMark, Duration, StateIcon, ToolIcon } from "./tool-marks";

const NAMED_TOOLS = 3;

/** What the agent did before answering, as one line that opens into a list. */
export function RunSteps({ run }: { run: RunView }) {
  const t = useTranslations("Agent");
  const listID = useId();
  const [open, setOpen] = useState(false);
  // A call still in progress shows in `RunProgress` or in its approval prompt.
  const steps = run.trace.filter(
    (item) =>
      item.kind !== "tool" || !["running", "waiting"].includes(toolState(item)),
  );
  if (steps.length === 0) return null;

  const calls = steps.filter((item) => item.kind === "tool");
  const tools = [...new Set(calls.map((item) => item.tool))];
  const named = tools.slice(0, NAMED_TOOLS);
  const incomplete = calls.filter((item) => toolState(item) !== "done").length;

  return (
    <Box>
      <UnstyledButton
        className={classes["steps-toggle"]}
        aria-expanded={open}
        aria-controls={listID}
        onClick={() => setOpen(!open)}
      >
        {named.map((tool) => (
          <ToolIcon key={tool} tool={tool} />
        ))}
        {named.length === 0 && (
          <IconListDetails size={16} aria-hidden style={{ flex: "none" }} />
        )}
        <Text span size="sm" truncate>
          {named.length > 0
            ? t("usedTools", {
                tools: named.join(", "),
                more: tools.length - named.length,
              })
            : t("activity", { count: steps.length })}
        </Text>
        {incomplete > 0 && (
          <>
            <IconAlertTriangle
              size={14}
              aria-hidden
              color="var(--mantine-color-orange-text)"
              style={{ flex: "none" }}
            />
            <Text span size="xs" flex="none">
              {t("incompleteCalls", { count: incomplete })}
            </Text>
          </>
        )}
        <IconChevronRight
          size={14}
          aria-hidden
          className={classes.chevron}
          data-open={open || undefined}
        />
      </UnstyledButton>
      <Collapse expanded={open} id={listID}>
        <Stack gap={6} className={classes.steps}>
          {steps.map((item, index) =>
            item.kind === "tool" ? (
              <CallStep key={`${item.step}:${item.callID}`} item={item} />
            ) : (
              <TraceNote key={`${item.kind}-${index}`} item={item} />
            ),
          )}
        </Stack>
      </Collapse>
    </Box>
  );
}

function CallStep({ item }: { item: ToolItem }) {
  const state = toolState(item);
  const permission = item.permission;
  return (
    <Box>
      <Group gap="xs" wrap="nowrap">
        <ToolIcon tool={item.tool} />
        <Text size="sm" flex="none" maw="50%" truncate>
          {item.tool}
        </Text>
        <Text size="sm" c="dimmed" truncate miw={0}>
          {summarizeArguments(item.arguments)}
        </Text>
        <DecisionMark permission={permission} />
        {(state === "error" || state === "interrupted") && (
          <StateIcon state={state} />
        )}
        <Duration ms={item.durationMs} />
      </Group>
      {permission?.state === "reject" && permission.message && (
        <Text size="xs" c="dimmed" pl="xl" className={classes.text}>
          {permission.message}
        </Text>
      )}
    </Box>
  );
}

/** What the run is doing now, unless an approval prompt or streaming text already shows it. */
export function RunProgress({
  run,
  waiting,
  reconnecting,
}: {
  run: RunView;
  waiting: boolean;
  reconnecting: boolean;
}) {
  const t = useTranslations("Agent");
  if (run.status !== "running") return null;
  if (!reconnecting && (waiting || run.typing)) return null;
  const call = run.trace.findLast(
    (item): item is ToolItem =>
      item.kind === "tool" && toolState(item) === "running",
  );
  return (
    <Group gap="xs" role="status" wrap="nowrap">
      <Loader size="xs" type="dots" aria-hidden />
      <Text size="sm" c="dimmed" truncate>
        {reconnecting
          ? t("reconnecting")
          : call
            ? t("runningTool", { tool: call.tool })
            : t("working")}
      </Text>
    </Group>
  );
}
