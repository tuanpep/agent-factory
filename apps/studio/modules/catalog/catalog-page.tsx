"use client";

import {
  Badge,
  Card,
  Group,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";

/** Compiled model-facing tool definitions with their source, risk and matching permission rules. */
export function CatalogPage() {
  const t = useTranslations("Catalog");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const categories = useLoad(
    useCallback(() => client.catalog.categories(), []),
  );
  const { data, error } = useLoad(
    useCallback(
      () =>
        client.catalog.tools({
          ...(search.trim() ? { q: search.trim() } : {}),
          ...(category ? { category } : {}),
        }),
      [search, category],
    ),
  );

  return (
    <Stack gap="md" maw={1000} mx="auto">
      <PageHeader title={t("title")} />
      <Group grow align="flex-end">
        <TextInput
          label={t("search")}
          placeholder={t("searchPlaceholder")}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <Select
          label={t("category")}
          placeholder={t("allCategories")}
          data={(categories.data ?? []).map((entry) => ({
            value: entry.name,
            label: t("categoryOption", {
              name: entry.name,
              count: entry.count,
            }),
          }))}
          value={category}
          onChange={setCategory}
          clearable
        />
      </Group>
      {!data ? (
        <LoadState error={error} />
      ) : data.length === 0 ? (
        <Text c="dimmed">{t("empty")}</Text>
      ) : (
        <Stack gap="sm">
          {data.map((tool) => (
            <Card key={tool.name} withBorder padding="sm">
              <Stack gap="xs">
                <Group justify="space-between">
                  <Text fw={600}>{tool.name}</Text>
                  <Group gap="xs">
                    <Badge variant="outline">{tool.category}</Badge>
                    <Badge variant="light">{t(`risks.${tool.risk}`)}</Badge>
                    <Badge
                      variant="light"
                      color={tool.review.state === "approved" ? "green" : "red"}
                    >
                      {t(
                        tool.review.state === "approved"
                          ? "reviewApproved"
                          : "reviewChanged",
                      )}
                    </Badge>
                  </Group>
                </Group>
                <Text size="sm">{tool.description}</Text>
                <Text size="xs" c="dimmed">
                  {tool.source.type === "toolbox"
                    ? t("source", {
                        name: tool.source.toolboxName,
                        value: tool.source.toolboxVersion,
                      })
                    : tool.source.type === "pack"
                      ? t("sourcePack", { name: tool.source.pack })
                      : t("sourceMcp", {
                          name: tool.source.mcpName,
                          tool: tool.source.remoteName,
                        })}
                  {tool.source.type === "toolbox" ? ` · ${tool.source.sourceID}` : ""}
                  {tool.version === null ? "" : ` · v${tool.version}`}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("pin")}:{" "}
                  <Text span ff="monospace">
                    {tool.pin.definitionHash}
                  </Text>
                </Text>
                {tool.review.state !== "approved" && (
                  <Text size="xs" c="red">
                    {t("reviewChangedHint", {
                      baseline: tool.review.baselineHash ?? "—",
                      current: tool.review.currentHash,
                    })}
                  </Text>
                )}
                <Text size="sm">
                  {t("defaultAction")}:{" "}
                  {t(`actions.${tool.permission.default}`)}
                </Text>
                {tool.permission.patterns.length > 0 && (
                  <Table withRowBorders={false} verticalSpacing={2}>
                    <Table.Tbody>
                      {tool.permission.patterns.map((rule, index) => (
                        <Table.Tr key={index}>
                          <Table.Td>
                            <Text size="sm" ff="monospace">
                              {rule.tool}:{rule.pattern}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="sm">{rule.action}</Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                )}
                <Text size="xs" fw={500}>
                  {t("parameters")}
                </Text>
                <Text
                  size="xs"
                  ff="monospace"
                  style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                >
                  {JSON.stringify(tool.parameters, null, 2)}
                </Text>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
