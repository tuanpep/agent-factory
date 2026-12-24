"use client";

import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Menu,
  Stack,
  Text,
} from "@mantine/core";
import { IconDots } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { LoadState } from "@/app/_components/load-state";
import classes from "./release.module.css";

export type RowAction = {
  key: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  color?: string;
};

export type RowBadge = { label: string; color?: string };

export type TimelineEntry = {
  key: string;
  title: string;
  /** What runs now. */
  live?: boolean;
  /** Labels that point at this version. */
  labels?: string[];
  badges?: RowBadge[];
  note?: string;
  /** Who and when. */
  meta?: ReactNode;
  actions?: RowAction[];
  /** Hashes and anything else nobody needs until they ask. */
  details?: ReactNode;
};

/** The saved draft, above every version. */
export type TimelineDraft = {
  badges?: RowBadge[];
  summary: ReactNode;
  actions?: RowAction[];
  children?: ReactNode;
  details?: ReactNode;
};

function Actions({ name, actions }: { name: string; actions: RowAction[] }) {
  const t = useTranslations("Release");
  if (actions.length === 0) return null;
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <ActionIcon
          type="button"
          variant="default"
          aria-label={t("actionsFor", { name })}
        >
          <IconDots size={16} aria-hidden />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {actions.map((action) => (
          <Menu.Item
            key={action.key}
            type="button"
            color={action.color}
            disabled={action.disabled}
            onClick={action.onClick}
          >
            {action.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

/** Hashes and the like, behind a button. */
function Details({
  name,
  open,
  onToggle,
  children,
}: {
  name: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("Release");
  return (
    <Box>
      <Button
        type="button"
        variant="subtle"
        size="compact-xs"
        px={0}
        aria-expanded={open}
        aria-label={t(open ? "hideDetailsOf" : "detailsOf", { name })}
        onClick={onToggle}
      >
        {t(open ? "hideDetails" : "details")}
      </Button>
      {open && <Box mt="xs">{children}</Box>}
    </Box>
  );
}

const badges = (entries: readonly RowBadge[] | undefined) =>
  entries?.map((entry) => (
    <Badge key={entry.label} variant="light" color={entry.color} size="sm">
      {entry.label}
    </Badge>
  ));

/** One list of versions, newest first, with the saved draft at the top. It holds no rules of any type. */
export function ReleaseTimeline({
  draft,
  entries,
  loading,
  error,
  onRetry,
  empty,
}: {
  draft?: TimelineDraft;
  entries: TimelineEntry[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  empty: string;
}) {
  const t = useTranslations("Release");
  const [open, setOpen] = useState<string>();
  return (
    <Box component="ol" className={classes.timeline} aria-label={t("caption")}>
      {draft && (
        <li className={classes.entry} data-draft>
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Group gap="xs">
              <Text fw={600}>{t("draft")}</Text>
              {badges(draft.badges)}
            </Group>
            <Actions name={t("draft")} actions={draft.actions ?? []} />
          </Group>
          <Stack gap="sm" mt={4}>
            <Text size="sm" c="dimmed" component="div">
              {draft.summary}
            </Text>
            {draft.details && (
              <Details
                name={t("draft")}
                open={open === "draft"}
                onToggle={() => setOpen(open === "draft" ? undefined : "draft")}
              >
                {draft.details}
              </Details>
            )}
            {draft.children}
          </Stack>
        </li>
      )}
      {error !== undefined ? (
        <li className={classes.entry}>
          <LoadState error={error} onRetry={onRetry} />
        </li>
      ) : loading ? (
        <li className={classes.entry}>
          <LoadState />
        </li>
      ) : entries.length === 0 ? (
        <li className={classes.entry}>
          <Text size="sm" c="dimmed">
            {empty}
          </Text>
        </li>
      ) : (
        entries.map((entry) => (
          <li
            key={entry.key}
            className={classes.entry}
            data-live={entry.live || undefined}
          >
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Group gap="xs">
                <Text fw={600}>{entry.title}</Text>
                {entry.live && (
                  <Badge color="green" size="sm">
                    {t("live")}
                  </Badge>
                )}
                {entry.labels?.map((label) => (
                  <Badge key={label} variant="outline" size="sm" tt="none">
                    {label}
                  </Badge>
                ))}
                {badges(entry.badges)}
              </Group>
              <Actions name={entry.title} actions={entry.actions ?? []} />
            </Group>
            {entry.note && <Text size="sm">{entry.note}</Text>}
            <Group gap="sm">
              {entry.meta && (
                <Text size="xs" c="dimmed" component="div">
                  {entry.meta}
                </Text>
              )}
            </Group>
            {entry.details && (
              <Details
                name={entry.title}
                open={open === entry.key}
                onToggle={() =>
                  setOpen(open === entry.key ? undefined : entry.key)
                }
              >
                {entry.details}
              </Details>
            )}
          </li>
        ))
      )}
    </Box>
  );
}
