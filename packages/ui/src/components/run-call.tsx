"use client";

import {
  ActionIcon,
  Box,
  Code,
  Collapse,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBan,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconFilePencil,
  IconFileText,
  IconFolder,
  IconHandStop,
  IconHelpCircle,
  IconNote,
  IconNotes,
  IconShieldCheck,
  IconShieldX,
  IconTool,
  IconTrash,
  IconUsers,
  IconWorld,
  IconX,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import classes from "./run-call.module.css";
import type { RunStatusValue } from "./run-status";

export type RunCallState =
  "running" | "waiting" | "done" | "failed" | "unknown" | "notRun" | "rejected";

/** What was decided about a call that had to be approved. */
export type RunDecision =
  | { state: "pending" }
  | { state: "unanswered" }
  | {
      state: "once" | "always" | "reject";
      timedOut: boolean;
      message?: string;
      remembered?: boolean;
      edit?: { edited: string };
    };

/** One tool call as the views here read it. */
export type RunCallValue = {
  tool: string;
  arguments: string;
  output?: string;
  isError?: boolean;
  durationMs?: number;
  permission: RunDecision | null;
  subagent?: {
    childRunID: string;
    agent: string;
    status?: RunStatusValue;
    usage?: { total: number };
    /** Its call is answered at once, so the child may still run after the call is done. */
    background?: boolean;
  };
};

/** Indents JSON for reading; anything else is returned as it came. */
export function prettyJson(text: string): string {
  const value = parseJson(text);
  return value === undefined ? text : JSON.stringify(value, null, 2);
}

/** A one-line hint of a tool call's arguments, such as the file it reads. */
export function summarizeArguments(text: string): string {
  const value = parseJson(text);
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return text;
  return Object.values(value)
    .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
    .join(" · ");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const icons: Record<string, typeof IconTool> = {
  list_files: IconFolder,
  read_file: IconFileText,
  write_file: IconFilePencil,
  memory_save: IconNote,
  memory_search: IconNotes,
  memory_forget: IconTrash,
  memory_update: IconFilePencil,
  http_fetch: IconWorld,
  get_current_time: IconClock,
  task: IconUsers,
};

/** The built-in tools have their own icon; any other tool gets the generic one. */
export function ToolIcon({ tool }: { tool: string }) {
  const Icon = Object.hasOwn(icons, tool) ? icons[tool] : IconTool;
  return (
    <Icon
      size={16}
      aria-hidden
      color="var(--mantine-color-dimmed)"
      style={{ flex: "none" }}
    />
  );
}

const stateColor: Record<RunCallState, string> = {
  running: "blue",
  waiting: "orange",
  unknown: "orange",
  notRun: "gray",
  done: "green",
  failed: "red",
  rejected: "red",
};

const stateIcon = {
  waiting: IconHandStop,
  unknown: IconHelpCircle,
  notRun: IconBan,
  done: IconCheck,
  failed: IconAlertTriangle,
  rejected: IconX,
};

export function StateIcon({ state }: { state: RunCallState }) {
  const t = useTranslations("RunOutcome.callState");
  const label = t(state);
  if (state === "running") return <Loader size={12} aria-label={label} />;
  const Icon = stateIcon[state];
  return (
    <Icon
      size={14}
      role="img"
      aria-label={label}
      color={`var(--mantine-color-${stateColor[state]}-text)`}
      style={{ flex: "none" }}
    />
  );
}

type Decided = Exclude<RunDecision, { state: "pending" }>;

/** Names what the user, or the timeout, decided about a call. */
export function useDecisionLabel() {
  const t = useTranslations("RunOutcome");
  return (permission: Decided) => {
    switch (permission.state) {
      case "unanswered":
        return t("unanswered");
      case "reject":
        return permission.timedOut
          ? t("decision.timedOut")
          : t("decision.rejected");
      case "always":
        return permission.edit
          ? t("decision.edited")
          : t(
              permission.remembered
                ? "decision.saveRequested"
                : "decision.approved",
            );
      case "once":
        return t(permission.edit ? "decision.edited" : "decision.allowedOnce");
    }
  };
}

export function DecisionMark({
  permission,
}: {
  permission: RunDecision | null;
}) {
  const decisionLabel = useDecisionLabel();
  if (!permission || permission.state === "pending") return null;
  const label = decisionLabel(permission);
  const allowed = permission.state === "once" || permission.state === "always";
  const Icon = allowed ? IconShieldCheck : IconShieldX;
  return (
    <Tooltip label={label}>
      <Box component="span" display="inline-flex" flex="none">
        <Icon
          size={16}
          role="img"
          aria-label={label}
          color={`var(--mantine-color-${allowed ? "green" : "red"}-text)`}
        />
      </Box>
    </Tooltip>
  );
}

export function Duration({ ms }: { ms: number | undefined }) {
  const t = useTranslations("RunOutcome");
  if (ms === undefined) return null;
  return (
    <Text span size="xs" c="dimmed" flex="none">
      {ms < 1000
        ? t("duration", { ms })
        : t("durationSeconds", { seconds: Math.round(ms / 100) / 10 })}
    </Text>
  );
}

/** A call in a list of steps: the tool, its target and how it ended. A plain success needs no mark. */
export function RunCallLine({
  call,
  state,
}: {
  call: RunCallValue;
  state: RunCallState;
}) {
  const permission = call.permission;
  const target = summarizeArguments(call.arguments);
  return (
    <Box>
      <Group gap="xs" wrap="nowrap">
        <ToolIcon tool={call.tool} />
        <Text size="sm" flex="none" maw="50%" truncate>
          {call.tool}
        </Text>
        {target && (
          <Text size="sm" c="dimmed" truncate miw={0}>
            {target}
          </Text>
        )}
        <DecisionMark permission={permission} />
        {state !== "done" && !(state === "rejected" && permission) && (
          <StateIcon state={state} />
        )}
        <Duration ms={call.durationMs} />
      </Group>
      {permission?.state === "reject" && permission.message && (
        <Text
          size="xs"
          c="dimmed"
          pl="xl"
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {permission.message}
        </Text>
      )}
    </Box>
  );
}

/** One tool call as a single line; open it to see its arguments and result. */
export function RunCall({
  call,
  state,
  onOpenRun,
}: {
  call: RunCallValue;
  state: RunCallState;
  /** Opens a delegated run, where the app can. */
  onOpenRun?: (runID: string) => void;
}) {
  const t = useTranslations("RunOutcome");
  const detailsID = useId();
  const [open, setOpen] = useState(false);
  const permission = call.permission;
  const child = call.subagent;
  const note = (content: ReactNode) => (
    <Text
      size="xs"
      c="dimmed"
      px="sm"
      pb="xs"
      style={{ overflowWrap: "anywhere" }}
    >
      {content}
    </Text>
  );

  return (
    <Paper withBorder radius="md">
      <UnstyledButton
        className={classes.header}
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
          <ToolIcon tool={call.tool} />
          <Text
            size="sm"
            fw={600}
            ff="monospace"
            truncate
            maw="55%"
            flex="none"
          >
            {call.tool}
          </Text>
          <Text size="sm" c="dimmed" ff="monospace" truncate flex={1} miw={0}>
            {summarizeArguments(call.arguments)}
          </Text>
          <DecisionMark permission={permission} />
          <Duration ms={call.durationMs} />
        </Group>
      </UnstyledButton>

      {child && (
        <Group gap="xs" px="sm" pb="xs">
          <Text size="xs" c="dimmed">
            {child.status
              ? t("subagent.finished", {
                  agent: child.agent,
                  status: t(`status.${child.status}`),
                  tokens: child.usage?.total ?? 0,
                })
              : t(
                  state === "running" || child.background
                    ? "subagent.running"
                    : "subagent.delegated",
                  { agent: child.agent },
                )}
          </Text>
          {onOpenRun && (
            <Tooltip label={t("subagent.open")}>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label={t("subagent.open")}
                onClick={() => onOpenRun(child.childRunID)}
              >
                <IconArrowRight size={16} aria-hidden />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      )}

      {state === "unknown" &&
        note(
          <>
            <IconAlertTriangle size={12} aria-hidden /> {t("callState.unknown")}
          </>,
        )}
      {permission?.state === "reject" &&
        permission.message &&
        note(permission.message)}
      {permission &&
        "edit" in permission &&
        permission.edit &&
        note(`${t("argumentsEdited")}: ${prettyJson(permission.edit.edited)}`)}

      <Collapse expanded={open} id={detailsID}>
        <Stack gap="xs" px="sm" pb="sm">
          <Text size="xs" c="dimmed" fw={500}>
            {t("arguments")}
          </Text>
          <Code block style={{ overflow: "auto" }}>
            {prettyJson(call.arguments)}
          </Code>
          {call.output !== undefined && (
            <>
              <Text size="xs" c="dimmed" fw={500}>
                {t("output")}
              </Text>
              <Code
                block
                c={call.isError ? "red" : undefined}
                mah={260}
                style={{ overflow: "auto" }}
              >
                {prettyJson(call.output)}
              </Code>
            </>
          )}
        </Stack>
      </Collapse>
    </Paper>
  );
}
