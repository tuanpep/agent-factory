"use client";

import { Anchor, Badge, Button, Card, Stack, Table, Text } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";
import { reviewStateColor } from "./review";

export function ToolboxList() {
  const t = useTranslations("Toolboxes");
  const { data, error } = useLoad(useCallback(() => client.toolbox.list(), []));

  return (
    <Stack gap="md" maw={880} mx="auto">
      <PageHeader
        title={t("title")}
        actions={
          <Button
            component={Link}
            href="/toolboxes/new"
            leftSection={<IconPlus size={16} aria-hidden />}
          >
            {t("new")}
          </Button>
        }
      />
      {!data ? (
        <LoadState error={error} />
      ) : data.length === 0 ? (
        <Text c="dimmed">{t("empty")}</Text>
      ) : (
        <Card>
          <Table.ScrollContainer minWidth={680}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("name")}</Table.Th>
                  <Table.Th>{t("owner")}</Table.Th>
                  <Table.Th>{t("prefix")}</Table.Th>
                  <Table.Th>{t("publishedVersion")}</Table.Th>
                  <Table.Th>{t("reviewState")}</Table.Th>
                  <Table.Th>{t("enabled")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.map((toolbox) => (
                  <Table.Tr key={toolbox.id}>
                    <Table.Td>
                      <Anchor
                        component={Link}
                        href={`/toolboxes/${toolbox.id}`}
                      >
                        {toolbox.name}
                      </Anchor>
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {toolbox.description}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {toolbox.ownerName ?? toolbox.ownerID ?? "—"}
                    </Table.Td>
                    <Table.Td>{toolbox.prefix}</Table.Td>
                    <Table.Td>
                      {toolbox.publishedVersion
                        ? `v${toolbox.publishedVersion}`
                        : t("unpublished")}
                    </Table.Td>
                    <Table.Td>
                      <Badge
                        variant="light"
                        color={reviewStateColor(toolbox.reviewState)}
                      >
                        {t(`reviewStates.${toolbox.reviewState ?? "none"}`)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Badge
                        variant="light"
                        color={toolbox.enabled ? "green" : "gray"}
                      >
                        {toolbox.enabled ? t("yes") : t("no")}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}
