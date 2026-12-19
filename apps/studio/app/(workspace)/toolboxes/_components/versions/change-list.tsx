"use client";

import { List, Text } from "@mantine/core";

import type { FieldChange, ToolChange } from "../../_lib/toolbox-diff";

export function ChangeList({ changes }: { changes: FieldChange[] }) {
  return (
    <List size="sm">
      {changes.map((change) => (
        <List.Item key={change.path}>
          <Text span ff="monospace" size="xs">
            {change.path}
          </Text>
          : {change.before} → {change.after}
        </List.Item>
      ))}
    </List>
  );
}

export function ToolChangeList({ changes }: { changes: ToolChange[] }) {
  return (
    <List size="sm">
      {changes.map((change) => (
        <List.Item key={change.toolName}>
          <Text span ff="monospace" size="xs">
            {change.toolName}
          </Text>
          : {change.before ?? "—"} → {change.after ?? "—"}
        </List.Item>
      ))}
    </List>
  );
}
