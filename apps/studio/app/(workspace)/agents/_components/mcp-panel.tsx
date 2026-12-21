"use client";

import { Anchor, Code, Group, Stack, Text } from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { CopyButton } from "@/app/_components/copy-button";
import { FormSection } from "@/app/_components/form-section";
import {
  mcpClientConfig,
  mcpEndpointUrl,
  mcpKeyLink,
  mcpToolPreview,
} from "../_lib/mcp";

const subscribeOrigin = () => () => {};
const originSnapshot = () => window.location.origin;
const serverOrigin = () => "";

/** How an MCP client reaches this saved agent: endpoint, config, key link and tools/list preview. */
export function McpPanel({
  agentID,
  spec,
}: {
  agentID: string;
  spec: AgentSpec.Info;
}) {
  const t = useTranslations("Agents.mcp");
  const origin = useSyncExternalStore(
    subscribeOrigin,
    originSnapshot,
    serverOrigin,
  );

  const url = mcpEndpointUrl(origin);
  const config = mcpClientConfig(spec.name, url);
  const preview = mcpToolPreview(spec);

  return (
    <FormSection
      id="mcp"
      title={t("title")}
      description={t("description")}
      actions={
        <Anchor component={Link} href={mcpKeyLink(agentID)} size="sm">
          {t("createKey")}
        </Anchor>
      }
    >
      <Stack gap="sm">
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t("endpoint")}
          </Text>
          <Group gap="xs" wrap="nowrap" align="center">
            <Code block data-testid="mcp-endpoint" style={{ flex: 1 }}>
              {url}
            </Code>
            <CopyButton text={url} label={t("copyEndpoint")} />
          </Group>
        </Stack>
        <Stack gap={4}>
          <Group justify="space-between" gap="xs" align="center">
            <Text size="sm" fw={500}>
              {t("config")}
            </Text>
            <CopyButton text={config} label={t("copyConfig")} />
          </Group>
          <Code block data-testid="mcp-config" style={{ overflow: "auto" }}>
            {config}
          </Code>
        </Stack>
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t("tool")}
          </Text>
          <Code block data-testid="mcp-tool" style={{ overflow: "auto" }}>
            {preview}
          </Code>
        </Stack>
      </Stack>
    </FormSection>
  );
}
