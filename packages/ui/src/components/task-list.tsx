"use client";

import { Badge, Group, List, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

export type TaskStatus = "open" | "doing" | "done" | "dropped";
export type TaskListValue = {
  objective: string;
  items: readonly { text: string; status: TaskStatus }[];
  tainted: boolean;
};

const colors: Record<TaskStatus, string> = {
  open: "gray",
  doing: "blue",
  done: "green",
  dropped: "gray",
};

/** A conversation's task list, read only. A model may have written any of it, so it is shown as plain text. */
export function TaskListView({ list }: { list: TaskListValue }) {
  const t = useTranslations("TaskList");
  return (
    <Stack gap="xs">
      {list.objective && (
        <Text
          size="sm"
          fw={600}
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {list.objective}
        </Text>
      )}
      {list.items.length > 0 && (
        <List
          listStyleType="none"
          spacing={4}
          size="sm"
          aria-label={t("items")}
        >
          {list.items.map((item, index) => (
            <List.Item key={index}>
              <Group gap="xs" wrap="nowrap" align="start">
                <Badge
                  variant="light"
                  color={colors[item.status]}
                  size="sm"
                  flex="none"
                >
                  {t(`status.${item.status}`)}
                </Badge>
                <Text
                  size="sm"
                  td={item.status === "dropped" ? "line-through" : undefined}
                  style={{ overflowWrap: "anywhere", minWidth: 0 }}
                >
                  {item.text}
                </Text>
              </Group>
            </List.Item>
          ))}
        </List>
      )}
      {list.tainted && (
        <Text size="xs" c="dimmed">
          {t("tainted")}
        </Text>
      )}
    </Stack>
  );
}
