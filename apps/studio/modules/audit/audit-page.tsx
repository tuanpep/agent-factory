"use client";

import { Alert, Button, Card, Stack, Table, Text } from "@mantine/core";
import type { Audit } from "@xone/contracts/audit";
import { IconFileDownload } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "../lib/client";
import { useAction } from "../lib/use-request";
import { exportFilename } from "./lib";

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function AuditPage() {
  const t = useTranslations("Audit");
  const { pending, error, runDetailed } = useAction();
  const [exported, setExported] = useState<Audit.Export>();

  async function generate() {
    const done = await runDetailed(() => client.audit.toolboxCalls({}));
    if ("failure" in done) return;
    setExported(done.value);
    downloadJson(done.value, exportFilename(done.value.generatedAt));
  }

  return (
    <Stack gap="md" maw={1080} mx="auto">
      <PageHeader
        title={t("title")}
        actions={
          <Button
            leftSection={<IconFileDownload size={16} aria-hidden />}
            loading={pending}
            onClick={() => void generate()}
          >
            {t("generate")}
          </Button>
        }
      />
      <Text size="sm" c="dimmed">
        {t("hint")}
      </Text>
      {error && <Alert color="red">{error}</Alert>}
      {exported && (
        <Stack gap="sm">
          <Alert color={exported.truncated ? "yellow" : "green"}>
            <Stack gap={4}>
              <Text size="sm">
                {t("items", { count: exported.items.length })}
              </Text>
              <Text size="xs" c="dimmed">
                {t("generated", { value: exported.generatedAt })}
              </Text>
              {exported.truncated && <Text size="sm">{t("truncated")}</Text>}
            </Stack>
          </Alert>
          <Card>
            {exported.items.length === 0 ? (
              <Text c="dimmed">{t("empty")}</Text>
            ) : (
              <Table.ScrollContainer minWidth={760}>
                <Table>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t("tool")}</Table.Th>
                      <Table.Th>{t("toolbox")}</Table.Th>
                      <Table.Th>{t("approval")}</Table.Th>
                      <Table.Th>{t("outcome")}</Table.Th>
                      <Table.Th>{t("time")}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {exported.items.map((call, index) => (
                      <Table.Tr key={`${call.runID}:${call.seq}:${index}`}>
                        <Table.Td>
                          <Text size="sm">{call.tool}</Text>
                          <Text size="xs" c="dimmed">
                            {call.runID}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {call.toolboxID
                            ? `${call.toolboxID}${call.toolboxVersion ? ` v${call.toolboxVersion}` : ""}`
                            : "—"}
                        </Table.Td>
                        <Table.Td>{call.approval}</Table.Td>
                        <Table.Td>{call.outcome}</Table.Td>
                        <Table.Td>
                          <Text size="xs">{call.time}</Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Card>
        </Stack>
      )}
    </Stack>
  );
}
