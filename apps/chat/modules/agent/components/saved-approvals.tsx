"use client";

import { ActionIcon, Alert, Loader, Group, Stack, Text } from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { errorMessage } from "../lib/format";

/** Approvals kept beyond a run. Loaded when opened, so they are current. */
export function SavedApprovals({
  rules,
  agentName,
  onOpen,
  onForget,
}: {
  rules: Permission.SavedRule[];
  agentName: (agentID: string) => string;
  onOpen: () => Promise<unknown>;
  onForget: (ruleID: string) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void onOpen()
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setLoading(false));
  }, [onOpen]);

  async function forget(id: string) {
    setPending(id);
    setError(null);
    await onForget(id).catch((cause: unknown) => setError(errorMessage(cause)));
    setPending(null);
  }

  return (
    <Stack gap="xs">
      {error && <Alert color="red">{error}</Alert>}
      {loading ? (
        <Group role="status">
          <Loader size="xs" aria-hidden />
          <Text size="sm">{t("loadingChat")}</Text>
        </Group>
      ) : rules.length === 0 ? (
        !error && (
          <Text size="sm" c="dimmed">
            {t("noSavedApprovals")}
          </Text>
        )
      ) : (
        <Stack
          gap="xs"
          component="ul"
          m={0}
          p={0}
          style={{ listStyle: "none" }}
        >
          {rules.map((rule) => (
            <Group
              key={rule.id}
              component="li"
              justify="space-between"
              wrap="nowrap"
            >
              <Text size="sm">
                {t("savedApproval", {
                  agent:
                    rule.agentID === null
                      ? t("anyAgent")
                      : agentName(rule.agentID),
                  tool: rule.tool,
                  pattern:
                    rule.pattern === "*" ? t("allResources") : rule.pattern,
                })}
              </Text>
              <ActionIcon
                variant="subtle"
                color="red"
                aria-label={t("forget")}
                loading={pending === rule.id}
                disabled={pending !== null}
                onClick={() => void forget(rule.id)}
              >
                <IconTrash size={16} aria-hidden />
              </ActionIcon>
            </Group>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
