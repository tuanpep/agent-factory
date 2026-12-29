"use client";

import { Alert, Anchor, Code, Group, List, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useSyncExternalStore } from "react";

import { CopyButton } from "@/app/_components/copy-button";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { useResource } from "@/app/_lib/use-request";
import { a2aBlockers, a2aCardUrl, a2aExample } from "../_lib/a2a";
import { mcpKeyLink } from "../_lib/mcp";

const subscribeOrigin = () => () => {};
const originSnapshot = () => window.location.origin;
const serverOrigin = () => "";
const loadSettings = async () => client.settings.get();

const CAPABILITIES = [
  "answers",
  "followUp",
  "questions",
  "approvals",
  "notifications",
  "files",
] as const;

/** How another agent reaches this one over A2A: card address, authentication, an example and what works. */
export function A2aPanel({
  agentID,
  live,
  admin,
}: {
  agentID: string;
  /** The version that is live. Unset when nothing is, and then no agent key can call this agent. */
  live?: number;
  /** Only administrators can create agent keys. */
  admin: boolean;
}) {
  const t = useTranslations("Agents.a2a");
  const origin = useSyncExternalStore(
    subscribeOrigin,
    originSnapshot,
    serverOrigin,
  );
  const settings = useResource("settings.info", loadSettings);
  const loadLive = useCallback(
    async () =>
      live === undefined ? undefined : client.agent.version(agentID, live),
    [agentID, live],
  );
  const version = useResource(
    `agent:${agentID}:version:${live ?? "none"}`,
    loadLive,
  );
  const blockers = a2aBlockers(
    settings.data?.a2aServer?.enabled,
    version.data?.spec,
  );

  const cardUrl = a2aCardUrl(origin, agentID);
  const example = a2aExample(origin, agentID);

  return (
    <FormSection
      id="a2a"
      title={t("title")}
      description={t("description")}
      actions={
        <Anchor component={Link} href="/usage?origin=a2a" size="sm">
          {t("usage")}
        </Anchor>
      }
    >
      <Stack gap="sm">
        {blockers.length > 0 && (
          <Alert color="yellow" title={t("blocked")}>
            <List size="sm">
              {blockers.map((blocker) => (
                <List.Item key={blocker}>{t(`blockers.${blocker}`)}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {live === undefined ? (
          <Alert color="blue" title={t("unpublishedTitle")}>
            {t("unpublished")}
          </Alert>
        ) : (
          <>
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t("card")}
              </Text>
              <Group gap="xs" wrap="nowrap" align="center">
                <Code block data-testid="a2a-card" style={{ flex: 1 }}>
                  {cardUrl}
                </Code>
                <CopyButton text={cardUrl} label={t("copyCard")} />
              </Group>
            </Stack>
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t("authentication")}
              </Text>
              <Text size="sm">{t("authenticationHint")}</Text>
              {admin ? (
                <Anchor component={Link} href={mcpKeyLink(agentID)} size="sm">
                  {t("createKey")}
                </Anchor>
              ) : (
                <Text size="sm" c="dimmed">
                  {t("askAdmin")}
                </Text>
              )}
            </Stack>
            <Stack gap={4}>
              <Group justify="space-between" gap="xs" align="center">
                <Text size="sm" fw={500}>
                  {t("example")}
                </Text>
                <CopyButton text={example} label={t("copyExample")} />
              </Group>
              <Code
                block
                data-testid="a2a-example"
                style={{ overflow: "auto" }}
              >
                {example}
              </Code>
            </Stack>
          </>
        )}
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t("works")}
          </Text>
          <List size="sm">
            {CAPABILITIES.map((capability) => (
              <List.Item key={capability}>
                {t(`capabilities.${capability}`)}
              </List.Item>
            ))}
          </List>
        </Stack>
      </Stack>
    </FormSection>
  );
}
