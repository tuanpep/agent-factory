"use client";

import { Anchor, List, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import Link from "next/link";

import type { NavigateHandler } from "./types";

export function ReferenceList({
  entries,
  emptyText,
  onNavigate,
}: {
  entries: { reference: Toolbox.Reference; group: string }[];
  emptyText: string;
  onNavigate?: NavigateHandler;
}) {
  if (entries.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {emptyText}
      </Text>
    );
  }
  return (
    <List size="sm">
      {entries.map(({ reference, group }) => (
        <List.Item key={`${reference.agentID}:${reference.version}`}>
          <Anchor
            component={Link}
            href={`/agents/${reference.agentID}`}
            size="sm"
            onNavigate={onNavigate}
          >
            {reference.agentName}
          </Anchor>{" "}
          v{reference.version} · {group}
          {reference.tools.length > 0 ? ` · ${reference.tools.join(", ")}` : ""}
        </List.Item>
      ))}
    </List>
  );
}
