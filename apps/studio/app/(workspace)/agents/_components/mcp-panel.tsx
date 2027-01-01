"use client";

import {
  Alert,
  Anchor,
  Code,
  Divider,
  Group,
  Stack,
  Text,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { CopyButton } from "@/app/_components/copy-button";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage, isNotFound } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import {
  mcpClientConfig,
  mcpEndpointUrl,
  mcpKeyLink,
  mcpSignInBlocker,
  mcpToolPreview,
} from "../_lib/mcp";

const subscribeOrigin = () => () => {};
const originSnapshot = () => window.location.origin;
const serverOrigin = () => "";
const loadSettings = async () => client.settings.get();
/** Null while signing in is unavailable: the server then answers 404 to the metadata. */
const loadResource = async () =>
  client.oauthMetadata.resource().then(
    (metadata) => metadata.resource,
    (cause: unknown) =>
      isNotFound(cause) ? null : Promise.reject(cause as Error),
  );

/** How an MCP client reaches this saved agent: sign-in address first, then an agent key, then the tool preview. */
export function McpPanel({
  agentID,
  spec,
  admin,
}: {
  agentID: string;
  spec: AgentSpec.Info;
  /** Only administrators can create agent keys. */
  admin: boolean;
}) {
  const t = useTranslations("Agents.mcp");
  const origin = useSyncExternalStore(
    subscribeOrigin,
    originSnapshot,
    serverOrigin,
  );
  const settings = useResource("settings.info", loadSettings);
  const resource = useResource("settings.signInResource", loadResource);
  const mcpServer = settings.data?.mcpServer;
  const failed = settings.error ?? resource.error;

  // The public origin is what clients compare, so it wins over the address this browser happens to use.
  const url = resource.data || mcpEndpointUrl(origin);
  const config = mcpClientConfig(spec.name, url);
  const preview = mcpToolPreview(spec);
  const blocker =
    mcpServer && resource.data !== undefined
      ? mcpSignInBlocker(mcpServer, resource.data)
      : undefined;

  const endpoint = (label: string) => (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      <Group gap="xs" wrap="nowrap" align="center">
        <Code block data-testid="mcp-endpoint" style={{ flex: 1 }}>
          {url}
        </Code>
        <CopyButton text={url} label={t("copyEndpoint")} />
      </Group>
    </Stack>
  );

  return (
    <FormSection id="mcp" title={t("title")} description={t("description")}>
      <Stack gap="sm">
        {!mcpServer || resource.data === undefined ? (
          <LoadState
            error={failed === undefined ? undefined : errorMessage(failed)}
            onRetry={() => {
              settings.reload();
              resource.reload();
            }}
          />
        ) : blocker ? (
          <>
            <Alert color="yellow" title={t(`blocked.${blocker}.title`)}>
              {t(`blocked.${blocker}.text`)}
            </Alert>
            {endpoint(t("endpoint"))}
          </>
        ) : (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {t("signIn.title")}
            </Text>
            {endpoint(t("signIn.address"))}
            <Text size="sm">{t("signIn.steps")}</Text>
            <Text size="sm">{t("signIn.access")}</Text>
            <Text size="sm" c="dimmed">
              {mcpServer.signIn.clients === "any"
                ? t("signIn.anyApp")
                : mcpServer.signIn.allowedHosts.length === 0
                  ? t("signIn.addedApps")
                  : t("signIn.listedApps", {
                      hosts: mcpServer.signIn.allowedHosts.join(", "),
                    })}
            </Text>
            <Anchor component={Link} href="/security" size="sm">
              {t("signIn.remove")}
            </Anchor>
          </Stack>
        )}
        <Divider />
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {t("key.title")}
          </Text>
          <Text size="sm">{t("key.hint")}</Text>
          {admin ? (
            <Anchor component={Link} href={mcpKeyLink(agentID)} size="sm">
              {t("createKey")}
            </Anchor>
          ) : (
            <Text size="sm" c="dimmed">
              {t("key.askAdmin")}
            </Text>
          )}
          <Anchor component={Link} href="/tokens" size="sm">
            {t("key.personal")}
          </Anchor>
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
        <Divider />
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
