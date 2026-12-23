"use client";

import { Box, Collapse, Stack, Text, UnstyledButton } from "@mantine/core";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { RunCallLine, ToolIcon } from "@xone/ui/components/run-call";
import { RunNote } from "@xone/ui/components/run-note";
import {
  IconAlertTriangle,
  IconChevronRight,
  IconListDetails,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import type { RunView, ToolItem } from "../lib/run-state";
import classes from "./agent.module.css";

const NAMED_TOOLS = 3;

/** What the agent did before answering, as one line that opens into a list. */
export function RunSteps({ run }: { run: RunView }) {
  const t = useTranslations("Agent");
  const listID = useId();
  const [open, setOpen] = useState(false);
  const ended = run.status !== "running";
  const state = (item: ToolItem) => RunTimeline.toolState(item, ended);
  // A call in progress shows in `RunProgress` or in its approval prompt.
  const steps = RunTimeline.steps(run).filter(
    (item) =>
      item.kind !== "tool" || !["running", "waiting"].includes(state(item)),
  );
  if (steps.length === 0) return null;

  const calls = steps.filter((item) => item.kind === "tool");
  const tools = [...new Set(calls.map((item) => item.tool))];
  const named = tools.slice(0, NAMED_TOOLS);
  const incomplete = calls.filter((item) => state(item) !== "done").length;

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
              <RunCallLine
                key={`${item.step}:${item.callID}`}
                call={item}
                state={state(item)}
              />
            ) : (
              <RunNote key={`${item.kind}-${index}`} item={item} />
            ),
          )}
        </Stack>
      </Collapse>
    </Box>
  );
}
