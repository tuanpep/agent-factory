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

export function AgentList() {
  const t = useTranslations("Agents");
  const { data, error } = useLoad(useCallback(() => client.agent.specs(), []));

  return (
    <Stack gap="md" maw={880} mx="auto">
      <PageHeader
        title={t("title")}
        actions={
          <Button
            component={Link}
            href="/agents/new"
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
          <Table.ScrollContainer minWidth={480}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("name")}</Table.Th>
                  <Table.Th>{t("category")}</Table.Th>
                  <Table.Th>{t("mode")}</Table.Th>
                  <Table.Th>{t("status")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.map(({ spec, errors }) => (
                  <Table.Tr key={spec.id}>
                    <Table.Td>
                      <Anchor component={Link} href={`/agents/${spec.id}`}>
                        {spec.name}
                      </Anchor>
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {spec.description}
                      </Text>
                    </Table.Td>
                    <Table.Td>{spec.category}</Table.Td>
                    <Table.Td>{t(`modes.${spec.mode}`)}</Table.Td>
                    <Table.Td>
                      <Badge
                        variant="light"
                        color={errors.length ? "red" : "green"}
                      >
                        {t(errors.length ? "broken" : "ready")}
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
