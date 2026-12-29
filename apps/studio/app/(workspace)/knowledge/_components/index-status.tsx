"use client";

import {
  Alert,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useCallback, useEffect } from "react";

import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { useAction, useLoad } from "@/app/_lib/use-request";
import { mayBuild } from "@/app/_lib/workspace-scope";

export function IndexStatus({ id, name }: { id: string; name: string }) {
  const t = useTranslations("Knowledge");
  const tComponents = useTranslations("Components");
  const load = useCallback(() => client.knowledge.index(id), [id]);
  const status = useLoad(load);
  const retry = useAction();
  const user = useOptionalAuth()?.user;
  const builds = !user || mayBuild(user);
  const { data, reload } = status;
  // Indexing finishes on the server: ask again while any document is still in it.
  useEffect(() => {
    if (!data?.documents.some((document) => document.embedding === "indexing"))
      return;
    const timer = setTimeout(reload, 2000);
    return () => clearTimeout(timer);
  }, [data, reload]);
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
            {retry.error && <Alert color="red">{retry.error}</Alert>}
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
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            {document.embedding === "indexing" && (
                              <Loader size="xs" />
                            )}
                            <Text size="sm">{t(document.embedding)}</Text>
                            {builds && document.embedding === "failed" && (
                              <Button
                                size="compact-xs"
                                variant="light"
                                disabled={retry.pending}
                                aria-label={t("retryDocument", {
                                  name: document.name,
                                })}
                                onClick={() =>
                                  void retry
                                    .run(() =>
                                      client.knowledge.retryIndexing(
                                        id,
                                        document.documentID,
                                      ),
                                    )
                                    .then((done) => done && reload())
                                }
                              >
                                {t("retry")}
                              </Button>
                            )}
                          </Group>
                          {document.error && (
                            <Text size="xs" c="red">
                              {document.error}
                            </Text>
                          )}
                        </Table.Td>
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
