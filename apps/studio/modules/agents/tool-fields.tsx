"use client";

import {
  ActionIcon,
  Button,
  Card,
  Group,
  Input,
  MultiSelect,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import type { ToolDraft } from "./agent-form";

/** The MCP servers and published toolboxes an agent takes its tools from. */
export function ToolFields({
  value,
  onChange,
  servers,
  toolboxes,
}: {
  value: ToolDraft[];
  onChange: (value: ToolDraft[]) => void;
  servers: Registry.Summary[];
  toolboxes: Toolbox.Summary[];
}) {
  const t = useTranslations("Agents");
  const set = (index: number, patch: Partial<ToolDraft>) =>
    onChange(
      value.map((tool, at) => (at === index ? { ...tool, ...patch } : tool)),
    );
  const taken = (source: ToolDraft["source"], ref: string) =>
    value.some((tool) => tool.source === source && tool.ref === ref);

  function add(key: string) {
    const [source, ref, rawVersion] = key.split(":") as [
      ToolDraft["source"],
      string,
      string | undefined,
    ];
    onChange([
      ...value,
      {
        source,
        ref,
        ...(source === "toolbox" ? { version: Number(rawVersion) } : {}),
        tools: [],
      },
    ]);
  }

  return (
    <Input.Wrapper label={t("tools")}>
      <Stack gap="xs">
        {value.map((tool, index) => {
          const toolbox =
            tool.source === "toolbox"
              ? toolboxes.find((item) => item.id === tool.ref)
              : undefined;
          const name =
            tool.source === "toolbox"
              ? `${toolbox?.name ?? tool.ref} v${tool.version ?? "?"}`
              : (servers.find((item) => item.id === tool.ref)?.name ??
                tool.ref);
          const only = {
            label: t("onlyTools"),
            placeholder: tool.tools.length ? undefined : t("allTools"),
            value: tool.tools,
            onChange: (tools: string[]) => set(index, { tools }),
          };

          return (
            <Card key={`${tool.source}:${tool.ref}`} withBorder padding="sm">
              <Stack gap="xs">
                <Group justify="space-between" wrap="nowrap">
                  <Text size="sm" fw={600}>
                    {tool.source === "mcp"
                      ? t("mcpServer", { name })
                      : t("toolbox", { name })}
                  </Text>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    aria-label={t("removeTool", { name })}
                    onClick={() =>
                      onChange(value.filter((_, at) => at !== index))
                    }
                  >
                    <IconTrash size={16} aria-hidden />
                  </ActionIcon>
                </Group>
                {tool.source === "toolbox" && toolbox && (
                  <Group gap="xs">
                    <Text size="xs" c="dimmed">
                      {t("toolboxVersion", {
                        version: tool.version ?? "?",
                        published: toolbox.publishedVersion ?? "?",
                      })}
                    </Text>
                    {toolbox.publishedVersion !== null &&
                      tool.version !== toolbox.publishedVersion && (
                        <Button
                          size="xs"
                          variant="light"
                          onClick={() =>
                            set(index, {
                              version: toolbox.publishedVersion ?? undefined,
                            })
                          }
                        >
                          {t("useLatestPublished", {
                            version: toolbox.publishedVersion,
                          })}
                        </Button>
                      )}
                  </Group>
                )}
                {tool.source === "toolbox" ? (
                  <MultiSelect
                    {...only}
                    data={toolbox?.publishedOperations ?? []}
                  />
                ) : (
                  <TagsInput {...only} />
                )}
                {tool.source === "toolbox" && (
                  <>
                    <Switch
                      label={t("discoverOnDemand")}
                      description={t("discoverHint")}
                      checked={Boolean(tool.discover)}
                      onChange={(event) =>
                        set(index, { discover: event.currentTarget.checked })
                      }
                    />
                    <Text size="xs" c="dimmed">
                      {t("toolboxPinNote")}
                    </Text>
                  </>
                )}
              </Stack>
            </Card>
          );
        })}
        <Select
          aria-label={t("addTool")}
          placeholder={t("addTool")}
          value={null}
          onChange={(key) => key && add(key)}
          data={[
            {
              group: t("mcpServers"),
              items: servers
                .filter((server) => !taken("mcp", server.id))
                .map((server) => ({
                  value: `mcp:${server.id}`,
                  label: server.name,
                })),
            },
            {
              group: t("toolboxes"),
              items: toolboxes
                .filter(
                  (toolbox) =>
                    toolbox.publishedVersion !== null &&
                    !taken("toolbox", toolbox.id),
                )
                .map((toolbox) => ({
                  value: `toolbox:${toolbox.id}:${toolbox.publishedVersion}`,
                  label: `${toolbox.name} v${toolbox.publishedVersion}`,
                })),
            },
          ]}
        />
      </Stack>
    </Input.Wrapper>
  );
}
