"use client";

import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  List,
  Stack,
  Text,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import {
  diffVersions,
  rollbackImpact,
  type FieldChange,
  type RollbackImpact,
} from "../../_lib/toolbox-diff";
import {
  resolveSelector,
  selectorText,
  type ResolvedVersion,
  type UsageEntry,
} from "../../_lib/version-usage";
import { ProcessDiagrams } from "../process/process-diagrams";

export type NavigateHandler = (event: { preventDefault: () => void }) => void;

export function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function bumpColor(bump: Toolbox.Bump): string {
  if (bump === "major") return "red";
  if (bump === "minor") return "orange";
  return "blue";
}

export function lifecycleColor(
  status: Toolbox.VersionStatus,
  deprecatedAt: string | null,
  yankedAt: string | null,
): string {
  if (yankedAt) return "red";
  if (deprecatedAt) return "orange";
  return status === "published" ? "green" : "gray";
}

function ChangeList({ changes }: { changes: FieldChange[] }) {
  return (
    <List size="sm">
      {changes.map((change) => (
        <List.Item key={change.path}>
          <Text span ff="monospace" size="xs">
            {change.path}
          </Text>
          : {change.before} → {change.after}
        </List.Item>
      ))}
    </List>
  );
}

type ReferenceEntry = {
  reference: Toolbox.Reference;
  group: string;
};

function ReferenceList({
  entries,
  emptyText,
  usage,
  versions,
  onNavigate,
}: {
  entries: ReferenceEntry[];
  emptyText: string;
  usage: readonly UsageEntry[];
  versions: readonly Toolbox.VersionSummary[];
  onNavigate?: NavigateHandler;
}) {
  const t = useTranslations("Toolboxes.versions");
  if (entries.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {emptyText}
      </Text>
    );
  }
  return (
    <List size="sm">
      {entries.map(({ reference, group }) => {
        const matched =
          usage.find(
            (entry) =>
              entry.agentID === reference.agentID &&
              entry.resolution?.build === reference.version,
          ) ?? usage.find((entry) => entry.agentID === reference.agentID);
        const selector = matched?.selector ?? reference.version;
        const resolution: ResolvedVersion | undefined =
          matched?.resolution ?? resolveSelector(reference.version, versions);
        return (
          <List.Item
            key={`${reference.agentID}:${reference.version}:${selectorText(selector)}`}
          >
            <Anchor
              component={Link}
              href={`/agents/${reference.agentID}`}
              size="sm"
              onNavigate={onNavigate}
            >
              {reference.agentName}
            </Anchor>{" "}
            <Text span ff="monospace" size="xs">
              {selectorText(selector)}
            </Text>
            {" · "}
            {resolution
              ? t("detail.resolvesTo", { value: resolution.semver })
              : t("detail.unresolved")}
            {" · "}
            {group}
            {reference.tools.length > 0
              ? ` · ${reference.tools.join(", ")}`
              : ""}
          </List.Item>
        );
      })}
    </List>
  );
}

export function VersionDetailCard({
  version,
  previous,
  diff,
  currentPublished,
  usage,
  versions,
  onClose,
  onNavigate,
}: {
  version: Toolbox.VersionDetail;
  previous?: Toolbox.VersionDetail;
  diff?: Toolbox.Diff;
  currentPublished: number | null;
  usage: readonly UsageEntry[];
  versions: readonly Toolbox.VersionSummary[];
  onClose: () => void;
  onNavigate?: NavigateHandler;
}) {
  const t = useTranslations("Toolboxes.versions");
  const locale = useLocale();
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
              {t("detail.title", {
                value: version.semver,
                version: version.version,
              })}
            </Text>
            <Group gap="xs" wrap="wrap">
              <Badge
                variant="light"
                color={lifecycleColor(
                  version.status,
                  version.deprecatedAt,
                  version.yankedAt,
                )}
              >
                {t(`history.status.${version.status}`)}
              </Badge>
              {version.deprecatedAt && (
                <Badge variant="light" color="orange">
                  {t("badges.deprecated")}
                </Badge>
              )}
              {version.yankedAt && (
                <Badge variant="light" color="red">
                  {t("badges.yanked")}
                </Badge>
              )}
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
                value: formatDate(version.createdAt, locale),
              })}
            </time>
          </Text>
          {version.publishedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={version.publishedAt}>
                {t("detail.publishedAt", {
                  value: formatDate(version.publishedAt, locale),
                })}
              </time>
            </Text>
          )}
          {version.deprecatedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={version.deprecatedAt}>
                {t("detail.deprecatedAt", {
                  value: formatDate(version.deprecatedAt, locale),
                })}
              </time>
            </Text>
          )}
          {version.yankedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={version.yankedAt}>
                {t("detail.yankedAt", {
                  value: formatDate(version.yankedAt, locale),
                })}
              </time>
            </Text>
          )}
        </Stack>
        <ProcessDiagrams composites={version.spec.composites} />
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
        {diff && (
          <Stack gap={4}>
            <Group gap="xs" wrap="wrap">
              <Text size="sm" fw={600}>
                {t("detail.bumpTitle")}
              </Text>
              <Badge variant="light" color={bumpColor(diff.bump)}>
                {t(`bump.${diff.bump}`)}
              </Badge>
            </Group>
            {diff.tools.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("detail.noBumpReasons")}
              </Text>
            ) : (
              <Stack gap="xs">
                {diff.tools.map((tool) => (
                  <Card key={tool.toolName} withBorder padding="xs" radius="sm">
                    <Stack gap={4}>
                      <Group gap="xs" wrap="wrap">
                        <Text span ff="monospace" size="xs">
                          {tool.toolName}
                        </Text>
                        <Badge
                          size="sm"
                          variant="light"
                          color={bumpColor(tool.bump)}
                        >
                          {t(`bump.${tool.bump}`)}
                        </Badge>
                        <Text size="xs" c="dimmed">
                          {t(`diffChange.${tool.change}`)}
                        </Text>
                      </Group>
                      <List size="xs">
                        {tool.reasons.map((reason, index) => (
                          <List.Item key={`${tool.toolName}:${index}`}>
                            {reason}
                          </List.Item>
                        ))}
                      </List>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            )}
          </Stack>
        )}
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
                  <List size="sm">
                    {changes.tools.map((change) => (
                      <List.Item key={change.toolName}>
                        <Text span ff="monospace" size="xs">
                          {change.toolName}
                        </Text>
                        : {change.before ?? "—"} → {change.after ?? "—"}
                      </List.Item>
                    ))}
                  </List>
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
            usage={usage}
            versions={versions}
            onNavigate={onNavigate}
          />
        </Stack>
      </Stack>
    </Card>
  );
}

export function RollbackImpactList({
  impact,
  usage,
  versions,
  onNavigate,
}: {
  impact: RollbackImpact;
  usage: readonly UsageEntry[];
  versions: readonly Toolbox.VersionSummary[];
  onNavigate?: NavigateHandler;
}) {
  const t = useTranslations("Toolboxes.versions");
  const entries = [
    ...impact.atCurrentPublished.map((reference) => ({
      reference,
      group: t("rollback.currentPublished", {
        version: impact.currentPublished ?? "?",
      }),
    })),
    ...impact.alreadyAtTarget.map((reference) => ({
      reference,
      group: t("rollback.alreadyTarget", { version: impact.target }),
    })),
    ...impact.other.map((reference) => ({
      reference,
      group: t("rollback.other"),
    })),
  ];
  return (
    <ReferenceList
      entries={entries}
      emptyText={t("rollback.noReferences")}
      usage={usage}
      versions={versions}
      onNavigate={onNavigate}
    />
  );
}
