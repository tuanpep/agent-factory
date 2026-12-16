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
  Textarea,
} from "@mantine/core";
import type { Catalog } from "@xone/contracts/catalog";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import type { Issues } from "../lib/issues";
import type { ToolDraft } from "./agent-form";

/** The packs, MCP servers and published toolboxes an agent takes its tools from. */
export function ToolFields({
  value,
  onChange,
  packs,
  servers,
  toolboxes,
  issues,
}: {
  value: ToolDraft[];
  onChange: (value: ToolDraft[]) => void;
  packs: Catalog.Pack[];
  servers: Registry.Summary[];
  toolboxes: Toolbox.Summary[];
  issues: Issues;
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
    const defaults = packs.find((pack) => pack.name === ref)?.defaults ?? {};
    onChange([
      ...value,
      {
        source,
        ref,
        ...(source === "toolbox" ? { version: Number(rawVersion) } : {}),
        tools: [],
        options:
          source === "pack" && Object.keys(defaults).length
            ? JSON.stringify(defaults, null, 2)
            : "",
      },
    ]);
  }

  return (
    <Input.Wrapper label={t("tools")}>
      <Stack gap="xs">
        {value.map((tool, index) => {
          const pack =
            tool.source === "pack"
              ? packs.find((item) => item.name === tool.ref)
              : undefined;
          const toolbox =
            tool.source === "toolbox"
              ? toolboxes.find((item) => item.id === tool.ref)
              : undefined;
          const name =
            tool.source === "pack"
              ? tool.ref
              : tool.source === "toolbox"
                ? `${toolbox?.name ?? tool.ref} v${tool.version ?? "?"}`
                : (servers.find((item) => item.id === tool.ref)?.name ??
                  tool.ref);
          const optionNames = Object.keys(
            (pack?.options.properties as object | undefined) ?? {},
          );
          const optionIssue = issues[`tools.${index}.options`];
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
                      : tool.source === "toolbox"
                        ? t("toolbox", { name })
                        : name}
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
                {pack ? (
                  <MultiSelect {...only} data={pack.tools} />
                ) : tool.source === "toolbox" ? (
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
                {optionNames.length > 0 && (
                  <Textarea
                    label={t("options")}
                    description={optionNames.join(", ")}
                    value={tool.options}
                    onChange={(event) =>
                      set(index, { options: event.currentTarget.value })
                    }
                    error={optionIssue && t("invalidJson")}
                    autosize
                    minRows={2}
                    ff="monospace"
                  />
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
              group: t("packs"),
              items: packs
                .filter((pack) => !taken("pack", pack.name))
                .map((pack) => ({
                  value: `pack:${pack.name}`,
                  label: pack.name,
                })),
            },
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
