"use client";

import { Badge, Button, Card, Group, List, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useFormatter, useTranslations } from "next-intl";

import { formatDateTimeValue } from "@/app/_lib/format";
import { diffVersions, rollbackImpact } from "../../_lib/toolbox-diff";
import { ChangeList, ToolChangeList } from "./change-list";
import { ReferenceList } from "./reference-list";
import type { NavigateHandler } from "./types";

export function VersionDetailCard({
  version,
  previous,
  currentPublished,
  onClose,
  onNavigate,
}: {
  version: Toolbox.VersionDetail;
  previous?: Toolbox.VersionDetail;
  currentPublished: number | null;
  onClose: () => void;
  onNavigate?: NavigateHandler;
}) {
  const t = useTranslations("Toolboxes.versions");
  const format = useFormatter();
  const changes = diffVersions(previous, version);
  const impact = rollbackImpact(
    version.references,
    currentPublished,
    version.version,
  );
  const references = [
    ...impact.atCurrentPublished.map((reference) => ({
      reference,
      group: t("detail.referenceCurrent", {
        version: currentPublished ?? "?",
      }),
    })),
    ...impact.alreadyAtTarget.map((reference) => ({
      reference,
      group: t("detail.referenceTarget", { version: version.version }),
    })),
    ...impact.other.map((reference) => ({
      reference,
      group: t("detail.referenceOther"),
    })),
  ];

  return (
    <Card withBorder padding="sm" radius="sm">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={4}>
            <Text fw={600}>
              {t("detail.title", { version: version.version })}
            </Text>
            <Group gap="xs" wrap="wrap">
              <Badge
                variant="light"
                color={version.status === "published" ? "green" : "gray"}
              >
                {t(`history.status.${version.status}`)}
              </Badge>
              {version.note && (
                <Text size="sm">
                  {t("detail.note", { value: version.note })}
                </Text>
              )}
              {version.revertedFrom !== null && (
                <Text size="sm">
                  {t("detail.revertedFrom", { version: version.revertedFrom })}
                </Text>
              )}
            </Group>
          </Stack>
          <Button type="button" size="xs" variant="subtle" onClick={onClose}>
            {t("detail.close")}
          </Button>
        </Group>
        <Stack gap={2}>
          <Text size="sm">
            <Text span fw={600}>
              {t("detail.hash")}:
            </Text>{" "}
            <Text
              span
              ff="monospace"
              size="xs"
              style={{ wordBreak: "break-all" }}
            >
              {version.hash}
            </Text>
          </Text>
          <Text size="xs" c="dimmed">
            <time dateTime={version.createdAt}>
              {t("detail.createdAt", {
                value: formatDateTimeValue(version.createdAt, format.dateTime),
              })}
            </time>
          </Text>
          {version.publishedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={version.publishedAt}>
                {t("detail.publishedAt", {
                  value: formatDateTimeValue(
                    version.publishedAt,
                    format.dateTime,
                  ),
                })}
              </time>
            </Text>
          )}
        </Stack>
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t("detail.specTitle")}
          </Text>
          <Text
            component="pre"
            size="xs"
            ff="monospace"
            style={{
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              margin: 0,
            }}
          >
            {JSON.stringify(version.spec, null, 2)}
          </Text>
        </Stack>
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {previous
              ? t("detail.changesTitle", { version: previous.version })
              : t("detail.firstVersion")}
          </Text>
          {previous &&
            (changes.spec.length === 0 && changes.tools.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("detail.noChanges")}
              </Text>
            ) : (
              <>
                {changes.spec.length > 0 && (
                  <ChangeList changes={changes.spec} />
                )}
                {changes.tools.length > 0 && (
                  <ToolChangeList changes={changes.tools} />
                )}
              </>
            ))}
        </Stack>
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t("detail.toolsTitle")}
          </Text>
          {version.tools.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("detail.noTools")}
            </Text>
          ) : (
            version.tools.map((tool) => (
              <Card key={tool.toolName} withBorder padding="xs" radius="sm">
                <Stack gap={4}>
                  <Text size="sm" fw={500}>
                    {tool.toolName}{" "}
                    <Text span ff="monospace" size="xs">
                      {tool.hash}
                    </Text>
                  </Text>
                  <Text
                    component="pre"
                    size="xs"
                    ff="monospace"
                    style={{
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      margin: 0,
                    }}
                  >
                    {JSON.stringify(tool.definition, null, 2)}
                  </Text>
                </Stack>
              </Card>
            ))
          )}
        </Stack>
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t("detail.testsTitle")}
          </Text>
          {version.tests.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("detail.noTests")}
            </Text>
          ) : (
            <List size="sm">
              {version.tests.map((test) => (
                <List.Item key={test.id}>
                  {test.operation}:{" "}
                  {test.passed ? t("detail.passed") : t("detail.failed")} ·{" "}
                  {test.result.request.method} {test.result.request.url}
                </List.Item>
              ))}
            </List>
          )}
        </Stack>
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t("detail.referencesTitle")}
          </Text>
          <ReferenceList
            entries={references}
            emptyText={t("rollback.noReferences")}
            onNavigate={onNavigate}
          />
        </Stack>
      </Stack>
    </Card>
  );
}
