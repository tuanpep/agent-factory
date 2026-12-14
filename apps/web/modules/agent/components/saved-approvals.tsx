"use client";

import {
  ActionIcon,
  Collapse,
  Group,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import type { Permission } from "@xone/contracts/permission";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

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
  const [open, setOpen] = useState(false);

  function toggle() {
    if (!open) void onOpen();
    setOpen(!open);
  }

  return (
    <Stack gap="xs">
      <UnstyledButton onClick={toggle} aria-expanded={open}>
        <Text size="sm" c="dimmed">
          {t("savedApprovals")}
        </Text>
      </UnstyledButton>
      <Collapse expanded={open}>
        {rules.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("noSavedApprovals")}
          </Text>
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
                  onClick={() => void onForget(rule.id)}
                >
                  <IconTrash size={16} aria-hidden />
                </ActionIcon>
              </Group>
            ))}
          </Stack>
        )}
      </Collapse>
    </Stack>
  );
}
