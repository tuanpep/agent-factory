"use client";

import { Box, Loader, Text, Tooltip } from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconFilePencil,
  IconFileText,
  IconFolder,
  IconHandStop,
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

import type { ToolItem, ToolState } from "../lib/run-state";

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

const stateColor: Record<ToolState, string> = {
  running: "blue",
  waiting: "orange",
  interrupted: "gray",
  done: "green",
  error: "red",
  rejected: "red",
};

export function StateIcon({ state }: { state: ToolState }) {
  const t = useTranslations("Agent.toolState");
  const label = t(state);
  const props = {
    size: 14,
    color: `var(--mantine-color-${stateColor[state]}-text)`,
    "aria-label": label,
    style: { flex: "none" },
  };

  if (state === "running") return <Loader size={12} aria-label={label} />;
  if (state === "waiting") return <IconHandStop {...props} />;
  if (state === "error" || state === "interrupted")
    return <IconAlertTriangle {...props} />;
  if (state === "rejected") return <IconX {...props} />;
  return <IconCheck {...props} />;
}

type Decided = Exclude<
  NonNullable<ToolItem["permission"]>,
  { state: "pending" }
>;

/** Names what the user, or the timeout, decided about a call. */
export function useDecisionLabel() {
  const t = useTranslations("Agent");
  return (permission: Decided) => {
    switch (permission.state) {
      case "unanswered":
        return t("toolState.interrupted");
      case "reject":
        return permission.timedOut ? t("timedOut") : t("rejected");
      case "always":
        return permission.edit
          ? t("approvedEdited")
          : t(permission.remembered ? "approvalSaveRequested" : "approved");
      case "once":
        return t(permission.edit ? "approvedEdited" : "allowedOnce");
    }
  };
}

export function DecisionMark({
  permission,
}: {
  permission: ToolItem["permission"];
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
  const t = useTranslations("Agent");
  if (ms === undefined) return null;
  return (
    <Text span size="xs" c="dimmed" flex="none">
      {ms < 1000
        ? t("duration", { ms })
        : t("durationSeconds", { seconds: Math.round(ms / 100) / 10 })}
    </Text>
  );
}
