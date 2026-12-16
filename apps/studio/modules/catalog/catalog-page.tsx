"use client";

import { Badge, Card, Group, Stack, Table, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";

/** Compiled model-facing tool definitions with their source, risk and matching permission rules. */
export function CatalogPage() {
  const t = useTranslations("Catalog");
  const { data, error } = useLoad(
    useCallback(() => client.catalog.tools(), []),
  );

  return (
    <Stack gap="md" maw={1000} mx="auto">
      <PageHeader title={t("title")} />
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
                  <Badge variant="light">{t(`risks.${tool.risk}`)}</Badge>
                </Group>
                <Text size="sm">{tool.description}</Text>
                <Text size="xs" c="dimmed">
                  {t("source", {
                    name: tool.source.toolboxName,
                    value: tool.source.toolboxVersion,
                  })}{" "}
                  · {tool.source.sourceID}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("pin")}:{" "}
                  <Text span ff="monospace">
                    {tool.pin.definitionHash}
                  </Text>
                </Text>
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
