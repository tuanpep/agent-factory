"use client";

import { Paper, Stack, Table, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { useLoad } from "@/app/_lib/use-request";

export function IndexStatus({ id, name }: { id: string; name: string }) {
  const t = useTranslations("Knowledge");
  const tComponents = useTranslations("Components");
  const load = useCallback(() => client.knowledge.index(id), [id]);
  const status = useLoad(load);
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="xs">
        <Text size="sm" fw={600}>
          {name}
        </Text>
        {!status.data ? (
          <LoadState error={status.error} onRetry={status.reload} />
        ) : (
          <>
            <Text size="xs" c="dimmed">
              {status.data.mode === "hybrid"
                ? t("hybrid", { model: status.data.model ?? "" })
                : t("keyword")}
            </Text>
            {status.data.documents.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("empty")}
              </Text>
            ) : (
              <Table.ScrollContainer
                type="native"
                minWidth={420}
                role="region"
                tabIndex={0}
                aria-label={tComponents("table.scrollRegion", {
                  name: t("document"),
                })}
              >
                <Table>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t("document")}</Table.Th>
                      <Table.Th>{t("passages")}</Table.Th>
                      <Table.Th>{t("vectors")}</Table.Th>
                      <Table.Th>{t("revision")}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {status.data.documents.map((document) => (
                      <Table.Tr key={document.documentID}>
                        <Table.Td>{document.name}</Table.Td>
                        <Table.Td>{document.chunks}</Table.Td>
                        <Table.Td>{t(document.embedding)}</Table.Td>
                        <Table.Td ff="monospace">
                          {document.revision?.slice(0, 12) ?? "—"}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </>
        )}
      </Stack>
    </Paper>
  );
}
