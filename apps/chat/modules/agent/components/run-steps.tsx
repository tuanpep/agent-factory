"use client";

import {
  Box,
  Collapse,
  Group,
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
import {
  currentPlan,
  questionExchanges,
  toolState,
  type RunView,
  type ToolItem,
} from "../lib/run-state";
import classes from "./agent.module.css";
import { TraceNote } from "./run-trace";
import { DecisionMark, Duration, StateIcon, ToolIcon } from "./tool-marks";

const NAMED_TOOLS = 3;

/** What the agent did before answering, as one line that opens into a list. */
export function RunSteps({ run }: { run: RunView }) {
  const t = useTranslations("Agent");
  const listID = useId();
  const [open, setOpen] = useState(false);
  const plan = currentPlan(run);
  const questionSteps = new Set(
    questionExchanges(run).map((exchange) => exchange.item.step),
  );
  // The current plan shows in the reply; a call in progress in `RunProgress` or in its approval prompt.
  const steps = run.trace.filter((item) =>
    item.kind === "tool"
      ? !["running", "waiting"].includes(toolState(item))
      : item !== plan &&
        !(item.kind === "thought" && questionSteps.has(item.step)) &&
        // Text written beside the last call can also be the answer; it is shown once, as the answer.
        !(
          item.kind === "thought" &&
          item.step === run.steps &&
          item.text === run.answer
        ),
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
  const target = summarizeArguments(item.arguments);
  return (
    <Box>
      <Group gap="xs" wrap="nowrap">
        <ToolIcon tool={item.tool} />
        <Text size="sm" flex="none" maw="50%" truncate>
          {item.tool}
        </Text>
        {target && (
          <Text size="sm" c="dimmed" truncate miw={0}>
            {target}
          </Text>
        )}
        <DecisionMark permission={permission} />
        {(state === "error" ||
          state === "interrupted" ||
          (state === "rejected" && !permission)) && <StateIcon state={state} />}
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
