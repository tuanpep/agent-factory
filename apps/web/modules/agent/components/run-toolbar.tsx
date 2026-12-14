"use client";

import { Button, Group, Select } from "@mantine/core";
import type { Agent } from "@xone/contracts/agent";
import type { Session } from "@xone/contracts/session";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** Pick the agent for new runs, or a session to continue; a session keeps its own agent. */
export function RunToolbar({
  agents,
  agent,
  onAgent,
  sessions,
  sessionID,
  onSession,
  onNewSession,
}: {
  agents: Agent.Summary[];
  /** The chosen agent's ID. */
  agent: string | null;
  onAgent: (agentID: string) => void;
  sessions: Session.Info[];
  sessionID: string | null;
  onSession: (sessionID: string | null) => void;
  onNewSession: () => void;
}) {
  const t = useTranslations("Agent");
  const current = sessions.find((session) => session.id === sessionID);

  return (
    <Group gap="xs" align="end">
      <Select
        aria-label={t("agent")}
        data={agents.map((item) => ({
          value: item.id,
          label: item.name,
        }))}
        value={current?.agentID ?? agent}
        onChange={(value) => value && onAgent(value)}
        disabled={current !== undefined || agents.length === 0}
        allowDeselect={false}
        w={180}
      />
      <Select
        aria-label={t("session")}
        placeholder={t("noSession")}
        data={sessions.map((session) => ({
          value: session.id,
          label: `${session.title} · ${session.agent}`,
        }))}
        value={sessionID}
        onChange={onSession}
        clearable
        flex={1}
        miw={200}
      />
      <Button
        variant="light"
        leftSection={<IconPlus size={16} aria-hidden />}
        onClick={onNewSession}
        disabled={agents.length === 0}
      >
        {t("newSession")}
      </Button>
    </Group>
  );
}
