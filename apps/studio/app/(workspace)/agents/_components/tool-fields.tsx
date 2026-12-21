"use client";

import {
  Anchor,
  Badge,
  Box,
  Button,
  Group,
  MultiSelect,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { CollectionCard } from "@/app/_components/collection-card";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { issueAt, type Issues } from "@/app/_lib/issues";
import type { ToolDraft } from "../_lib/agent-form";

/** The MCP servers and published toolbox versions an agent takes its tools from. */
export function ToolFields({
  value,
  onChange,
  servers,
  toolboxes,
  issues,
  disabled,
}: {
  value: ToolDraft[];
  onChange: (value: ToolDraft[]) => void;
  servers: Registry.Summary[];
  toolboxes: Toolbox.Summary[];
  issues?: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");

  const taken = (source: ToolDraft["source"], ref: string) =>
    value.some((tool) => tool.source === source && tool.ref === ref);

  const patch = (index: number, change: Partial<ToolDraft>) =>
    onChange(
      value.map((tool, at) => (at === index ? { ...tool, ...change } : tool)),
    );

  const mcpOptions = servers
    .filter((server) => !taken("mcp", server.id))
    .map((server) => ({ value: `mcp:${server.id}`, label: server.name }));
  const toolboxOptions = toolboxes
    .filter(
      (toolbox) =>
        toolbox.publishedVersion !== null && !taken("toolbox", toolbox.id),
    )
    .map((toolbox) => ({
      value: `toolbox:${toolbox.id}:${toolbox.publishedVersion}`,
      label: `${toolbox.name} v${toolbox.publishedVersion}`,
    }));

  const pickerData = [
    ...(mcpOptions.length > 0
      ? [{ group: t("mcpServers"), items: mcpOptions }]
      : []),
    ...(toolboxOptions.length > 0
      ? [{ group: t("toolboxes"), items: toolboxOptions }]
      : []),
  ];

  function add(key: string | null) {
    if (!key) return;
    const [source, ref, rawVersion] = key.split(":");
    if (!ref) return;
    if (source === "toolbox") {
      const version = Number(rawVersion);
      if (!Number.isInteger(version) || version < 1) return;
      if (taken("toolbox", ref)) return;
      onChange([...value, { source: "toolbox", ref, version, tools: [] }]);
      return;
    }
    if (source === "mcp") {
      if (taken("mcp", ref)) return;
      onChange([...value, { source: "mcp", ref, tools: [] }]);
    }
  }

  return (
    <Box id={fieldAnchorId("tools")}>
      <Stack gap="sm">
        <Select
          aria-label={t("addTool")}
          placeholder={t("addTool")}
          data={pickerData}
          value={null}
          onChange={add}
          searchable
          clearable={false}
          disabled={disabled || pickerData.length === 0}
          leftSection={<IconPlus size={16} aria-hidden />}
        />
        {value.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("toolsEmpty")}
          </Text>
        ) : (
          value.map((tool, index) => {
            const toolbox =
              tool.source === "toolbox"
                ? toolboxes.find((item) => item.id === tool.ref)
                : undefined;
            const server =
              tool.source === "mcp"
                ? servers.find((item) => item.id === tool.ref)
                : undefined;
            const name =
              tool.source === "toolbox"
                ? `${toolbox?.name ?? tool.ref} v${tool.version ?? "?"}`
                : (server?.name ?? tool.ref);
            const coverage =
              tool.tools.length === 0
                ? t("allTools")
                : t("toolCoverage", { count: tool.tools.length });
            const toolIssue = issueAt(issues ?? {}, `tools.${index}`);
            const onlyTools = {
              label: t("onlyTools"),
              placeholder: t("allTools"),
              value: tool.tools,
              onChange: (tools: string[]) => patch(index, { tools }),
              disabled,
            };

            return (
              <Box
                key={`${tool.source}:${tool.ref}:${index}`}
                id={fieldAnchorId(`tools.${index}`)}
              >
                <CollectionCard
                  title={name}
                  meta={
                    <Group gap={6} wrap="nowrap">
                      <Badge
                        variant="light"
                        size="sm"
                        color={tool.source === "mcp" ? "blue" : "teal"}
                      >
                        {t(`toolType.${tool.source}`)}
                      </Badge>
                      <Text size="xs" c="dimmed">
                        {coverage}
                      </Text>
                    </Group>
                  }
                  removeLabel={t("removeTool", { name })}
                  onRemove={() =>
                    onChange(value.filter((_, at) => at !== index))
                  }
                  removeDisabled={disabled}
                >
                  <Stack gap="sm" style={{ flex: 1, minWidth: 0 }}>
                    {tool.source === "toolbox" ? (
                      <>
                        <Group gap="xs" wrap="wrap" align="center">
                          <Text size="xs" c="dimmed">
                            {t("toolboxVersion", {
                              version: tool.version ?? "?",
                              published: toolbox?.publishedVersion ?? "?",
                            })}
                          </Text>
                          {toolbox?.publishedVersion != null &&
                            toolbox.publishedVersion !== tool.version && (
                              <Button
                                type="button"
                                size="xs"
                                variant="light"
                                disabled={disabled}
                                onClick={() =>
                                  patch(index, {
                                    version:
                                      toolbox.publishedVersion ?? undefined,
                                  })
                                }
                              >
                                {t("useLatestPublished", {
                                  version: toolbox.publishedVersion,
                                })}
                              </Button>
                            )}
                          <Anchor
                            component={Link}
                            href={`/toolboxes/${tool.ref}?tab=versions`}
                            size="xs"
                          >
                            {t("viewToolboxVersions", {
                              name: toolbox?.name ?? tool.ref,
                            })}
                          </Anchor>
                        </Group>
                        <MultiSelect
                          {...onlyTools}
                          data={[
                            ...new Set([
                              ...(toolbox?.publishedOperations ?? []),
                              ...tool.tools,
                            ]),
                          ]}
                          searchable
                        />
                        <Switch
                          label={t("discoverOnDemand")}
                          description={t("discoverHint")}
                          checked={Boolean(tool.discover)}
                          onChange={(event) =>
                            patch(index, {
                              discover: event.currentTarget.checked
                                ? true
                                : undefined,
                            })
                          }
                          disabled={disabled}
                        />
                        <Text size="xs" c="dimmed">
                          {t("toolboxPinNote")}
                        </Text>
                      </>
                    ) : (
                      <TagsInput {...onlyTools} />
                    )}
                    {toolIssue && (
                      <Text size="xs" c="red">
                        {toolIssue}
                      </Text>
                    )}
                  </Stack>
                </CollectionCard>
              </Box>
            );
          })
        )}
      </Stack>
    </Box>
  );
}
