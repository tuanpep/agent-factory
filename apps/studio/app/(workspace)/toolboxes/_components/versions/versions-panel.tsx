"use client";

import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  List,
  Select,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import {
  canApprove,
  canDirectPublish,
  canManageToolbox,
  canRollback,
  canSubmit,
  isAdmin,
  ownsToolbox,
} from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  conflictFromFailure,
  decideReviewInput,
  publishInput,
  rollbackInput,
  submitReviewInput,
} from "../../_lib/review";
import { manifestApi } from "../../_lib/manifest-api";
import {
  deprecateVersion,
  diff as fetchDiff,
  undeprecateVersion,
  yankVersion,
} from "../../_lib/toolbox-api";
import {
  bumpsAtOrAbove,
  bumpSemver,
  BUMP_RANK,
  diffVersions,
  hashMatchState,
  rollbackImpact,
  type FieldChange,
  type RollbackImpact,
} from "../../_lib/toolbox-diff";
import type { ExpectedVersions } from "../../_lib/toolbox-form";
import {
  resolveSelector,
  selectorText,
  usageEntries,
  type ResolvedVersion,
  type UsageEntry,
} from "../../_lib/version-usage";

type NavigateHandler = (event: { preventDefault: () => void }) => void;

export type VersionsPanelProps = {
  detail?: Toolbox.Detail;
  user: Auth.User;
  expected: ExpectedVersions;
  dirty: boolean;
  busy?: boolean;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
  onNavigate?: NavigateHandler;
};

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Save an exported manifest through a temporary object URL and release it after the click. */
function downloadManifest(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

function bumpColor(bump: Toolbox.Bump): string {
  if (bump === "major") return "red";
  if (bump === "minor") return "orange";
  return "blue";
}

function lifecycleColor(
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

function VersionDetailCard({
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

function ReviewRecordDetails({ record }: { record: ToolboxReview.Record }) {
  const t = useTranslations("Toolboxes.versions");
  const locale = useLocale();
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="wrap">
        <Text size="sm" fw={500}>
          {t("review.version", { version: record.version })}
        </Text>
        <StatusBadge kind="toolboxReview" value={record.state} />
      </Group>
      <Text size="sm">
        {t("review.submittedBy", { name: record.submitterName })}
      </Text>
      <Text size="xs" c="dimmed">
        <time dateTime={record.createdAt}>
          {t("review.submittedAt", {
            value: formatDate(record.createdAt, locale),
          })}
        </time>
      </Text>
      {record.note && (
        <Text size="sm">{t("review.recordNote", { value: record.note })}</Text>
      )}
      {record.reviewerName && (
        <Text size="sm">
          {t("review.reviewedBy", { name: record.reviewerName })}
        </Text>
      )}
      {record.decidedAt && (
        <Text size="xs" c="dimmed">
          <time dateTime={record.decidedAt}>
            {t("review.decidedAt", {
              value: formatDate(record.decidedAt, locale),
            })}
          </time>
        </Text>
      )}
      {record.decisionNote && (
        <Text size="sm">
          {t("review.recordDecisionNote", { value: record.decisionNote })}
        </Text>
      )}
      {record.publishedVersion !== null && (
        <Text size="sm">
          {t("review.publishedVersion", { version: record.publishedVersion })}
        </Text>
      )}
    </Stack>
  );
}

function RollbackImpactList({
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

export function VersionsPanel(props: VersionsPanelProps) {
  const t = useTranslations("Toolboxes.versions");
  if (!props.detail) {
    return (
      <FormSection id="versions" title={t("title")}>
        <Text size="sm" c="dimmed">
          {t("saveFirst")}
        </Text>
      </FormSection>
    );
  }
  return <SavedVersionsPanel {...props} detail={props.detail} />;
}

function SavedVersionsPanel(
  props: VersionsPanelProps & { detail: Toolbox.Detail },
) {
  const {
    detail,
    user,
    expected,
    dirty,
    busy = false,
    onDetailChange,
    onReviewChange,
    onConflict,
    onNavigate,
  } = props;
  const t = useTranslations("Toolboxes.versions");
  const locale = useLocale();
  const id = detail.id;
  const directPublish = canDirectPublish(user, detail);
  const lifecycleAllowed = canManageToolbox(user, detail.ownerID);
  const rollbackAllowed = canRollback(user, detail);
  const ownerContributor = !isAdmin(user) && ownsToolbox(user, detail.ownerID);
  const canSubmitNow = canSubmit(user, detail);
  const canDecide = detail.review !== null && canApprove(user, detail.review);
  const loadVersions = useCallback(() => client.toolbox.versions(id), [id]);
  const loadReviews = useCallback(() => client.toolbox.reviews(id), [id]);
  // Definitions are admin-only. They only add each agent's stored selector, which the version references carry too.
  const admin = isAdmin(user);
  const loadAgents = useCallback(
    () => (admin ? client.agent.specs() : Promise.resolve(undefined)),
    [admin],
  );
  const versions = useResource(`toolbox:${id}:versions`, loadVersions);
  const reviews = useResource(`toolbox:${id}:reviews`, loadReviews);
  const agents = useResource(
    admin ? "agent.specs" : "toolbox:no-agent-specs",
    loadAgents,
  );
  const loadPublishDiff = useCallback(async () => {
    if (!directPublish || detail.publishedVersion === null) return undefined;
    return fetchDiff(id, detail.publishedVersion, detail.draftVersion);
  }, [directPublish, detail.draftVersion, detail.publishedVersion, id]);
  const publishDiff = useResource(
    `toolbox:${id}:publish-diff:${detail.publishedVersion ?? "none"}:${detail.draftVersion}`,
    loadPublishDiff,
  );

  const [selectedVersion, setSelectedVersion] = useState<number>();
  const loadSelected = useCallback(async () => {
    if (selectedVersion === undefined) return undefined;
    const previousPublished = (versions.data ?? [])
      .filter(
        (entry) =>
          entry.status === "published" && entry.version < selectedVersion,
      )
      .reduce<Toolbox.VersionSummary | undefined>(
        (latest, entry) =>
          latest === undefined || entry.version > latest.version
            ? entry
            : latest,
        undefined,
      );
    const [version, previous] = await Promise.all([
      client.toolbox.version(id, selectedVersion),
      previousPublished
        ? client.toolbox.version(id, previousPublished.version)
        : Promise.resolve(undefined),
    ]);
    const diff = previous
      ? await fetchDiff(id, previous.version, version.version)
      : undefined;
    return { version, previous, diff };
  }, [id, selectedVersion, versions.data]);
  const versionResource = useResource(
    selectedVersion === undefined
      ? `toolbox:${id}:version:none`
      : `toolbox:${id}:version:${selectedVersion}`,
    loadSelected,
  );

  const publishAction = useAction();
  const submitAction = useAction();
  const approveAction = useAction();
  const rejectAction = useAction();
  const rollbackAction = useAction();
  const lifecycleAction = useAction();

  const [publishNote, setPublishNote] = useState("");
  const [submitNote, setSubmitNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [reviewIssues, setReviewIssues] = useState<Issues>({});
  const [reviewError, setReviewError] = useState<string>();
  const [versionError, setVersionError] = useState<string>();
  const [rollbackTarget, setRollbackTarget] = useState<Toolbox.VersionDetail>();
  const [preparingRollback, setPreparingRollback] = useState<number>();
  const [rollbackError, setRollbackError] = useState<string>();
  const [exportingVersion, setExportingVersion] = useState<number>();
  const [lifecycleError, setLifecycleError] = useState<string>();
  const [bumpChoice, setBumpChoice] = useState<{
    key: string;
    bump: Toolbox.Bump;
  }>();

  const computedBump =
    detail.publishedVersion === null ? undefined : publishDiff.data?.bump;
  const bumpKey = `${id}:${detail.draftVersion}:${detail.publishedVersion ?? "none"}:${computedBump ?? "none"}`;
  const selectedBump = computedBump
    ? bumpChoice?.key === bumpKey &&
      BUMP_RANK[bumpChoice.bump] > BUMP_RANK[computedBump]
      ? bumpChoice.bump
      : computedBump
    : undefined;
  const publishedSummary = versions.data?.find(
    (entry) => entry.version === detail.publishedVersion,
  );
  const nextSemver =
    publishedSummary && selectedBump
      ? bumpSemver(publishedSummary.semver, selectedBump)
      : undefined;
  const computedNextSemver =
    publishedSummary && computedBump
      ? bumpSemver(publishedSummary.semver, computedBump)
      : undefined;
  const usage = usageEntries(id, agents.data ?? [], versions.data ?? []);
  const blocked =
    busy ||
    publishAction.pending ||
    submitAction.pending ||
    approveAction.pending ||
    rejectAction.pending ||
    rollbackAction.pending ||
    lifecycleAction.pending ||
    preparingRollback !== undefined ||
    exportingVersion !== undefined;

  function handleActionFailure(cause: unknown) {
    const conflict = conflictFromFailure(cause);
    if (conflict) {
      setReviewIssues({});
      setReviewError(undefined);
      onConflict(conflict);
      return;
    }
    const mapped = mapError(cause);
    setReviewIssues(mapped.issues);
    setReviewError(mapped.message);
  }

  function applyLocalIssues(issues: Issues) {
    setReviewIssues(issues);
    const messages = Object.values(issues);
    setReviewError(issues.note ? undefined : messages.join(" "));
  }

  async function handlePublish() {
    const bump =
      selectedBump && computedBump && selectedBump !== computedBump
        ? selectedBump
        : undefined;
    const found = publishInput(publishNote, expected, bump);
    if ("issues" in found) {
      applyLocalIssues(found.issues);
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    const done = await publishAction.runDetailed(() =>
      client.toolbox.publish(id, found.input),
    );
    if ("failure" in done) {
      handleActionFailure(done.failure);
      return;
    }
    setPublishNote("");
    setBumpChoice(undefined);
    onDetailChange(done.value);
  }

  async function handleSubmit() {
    const found = submitReviewInput(submitNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues);
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    const done = await submitAction.runDetailed(() =>
      client.toolbox.submit(id, found.input),
    );
    if ("failure" in done) {
      handleActionFailure(done.failure);
      return;
    }
    setSubmitNote("");
    onReviewChange(done.value);
  }

  async function handleDecision(kind: "approve" | "reject") {
    const review = detail.review;
    if (!review) return;
    const found = decideReviewInput(decisionNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues);
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    if (kind === "approve") {
      const done = await approveAction.runDetailed(() =>
        client.toolbox.approve(id, review.id, found.input),
      );
      if ("failure" in done) {
        handleActionFailure(done.failure);
        return;
      }
      setDecisionNote("");
      onDetailChange(done.value);
      return;
    }
    const done = await rejectAction.runDetailed(() =>
      client.toolbox.reject(id, review.id, found.input),
    );
    if ("failure" in done) {
      handleActionFailure(done.failure);
      return;
    }
    setDecisionNote("");
    onReviewChange(done.value);
  }

  async function handleExport(version: number) {
    setVersionError(undefined);
    setExportingVersion(version);
    try {
      const exported = await manifestApi.export(
        id,
        version,
        `${detail.spec.name}.json`,
      );
      downloadManifest(exported.blob, exported.filename);
    } catch (cause) {
      const conflict = conflictFromFailure(cause);
      if (conflict) onConflict(conflict);
      else setVersionError(mapError(cause).message);
    } finally {
      setExportingVersion(undefined);
    }
  }

  async function openRollback(version: number) {
    setVersionError(undefined);
    setRollbackError(undefined);
    const loaded =
      selectedVersion === version ? versionResource.data?.version : undefined;
    if (loaded !== undefined && loaded.version === version) {
      setRollbackTarget(loaded);
      return;
    }
    setPreparingRollback(version);
    try {
      setRollbackTarget(await client.toolbox.version(id, version));
    } catch (cause) {
      const conflict = conflictFromFailure(cause);
      if (conflict) onConflict(conflict);
      else setVersionError(mapError(cause).message);
    } finally {
      setPreparingRollback(undefined);
    }
  }

  async function handleRollback(): Promise<boolean> {
    if (!rollbackTarget) return true;
    const found = rollbackInput(rollbackTarget.version, expected);
    if ("issues" in found) {
      setRollbackError(Object.values(found.issues).join(" "));
      return false;
    }
    const done = await rollbackAction.runDetailed(() =>
      client.toolbox.rollback(id, found.input),
    );
    if ("failure" in done) {
      const conflict = conflictFromFailure(done.failure);
      if (conflict) {
        setRollbackError(undefined);
        onConflict(conflict);
        return true;
      }
      setRollbackError(mapError(done.failure).message);
      return false;
    }
    setRollbackError(undefined);
    onDetailChange(done.value);
    return true;
  }

  async function handleLifecycle(
    version: number,
    action: "deprecate" | "undeprecate" | "yank",
  ) {
    setLifecycleError(undefined);
    const done = await lifecycleAction.runDetailed(() =>
      action === "deprecate"
        ? deprecateVersion(id, version)
        : action === "undeprecate"
          ? undeprecateVersion(id, version)
          : yankVersion(id, version),
    );
    if ("failure" in done) {
      const conflict = conflictFromFailure(done.failure);
      if (conflict) {
        onConflict(conflict);
        return;
      }
      setLifecycleError(mapError(done.failure).message);
      return;
    }
    invalidate(`toolbox:${id}`);
    invalidate("toolbox.list");
  }

  const matchState = hashMatchState(detail);
  const versionsLoading =
    versions.data === undefined && versions.error === undefined;
  const versionsError =
    versions.error === undefined ? undefined : errorMessage(versions.error);

  const versionColumns: DataTableColumn<Toolbox.VersionSummary>[] = [
    {
      key: "version",
      header: t("history.columns.version"),
      render: (row) => (
        <Stack gap={0}>
          <Text size="sm" fw={500}>
            {row.semver}
          </Text>
          <Text size="xs" c="dimmed">
            {t("history.buildLabel", { version: row.version })}
          </Text>
        </Stack>
      ),
    },
    {
      key: "status",
      header: t("history.columns.status"),
      render: (row) => (
        <Group gap={4} wrap="wrap" miw="max-content">
          <Badge
            variant="light"
            color={lifecycleColor(row.status, row.deprecatedAt, row.yankedAt)}
          >
            {t(`history.status.${row.status}`)}
          </Badge>
          {row.deprecatedAt && (
            <Badge variant="light" color="orange">
              {t("badges.deprecated")}
            </Badge>
          )}
          {row.yankedAt && (
            <Badge variant="light" color="red">
              {t("badges.yanked")}
            </Badge>
          )}
        </Group>
      ),
    },
    {
      key: "hash",
      header: t("history.columns.hash"),
      render: (row) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {row.hash}
        </Text>
      ),
    },
    {
      key: "details",
      header: t("history.columns.details"),
      render: (row) => (
        <Stack gap={2}>
          {row.note && (
            <Text size="sm">{t("history.note", { value: row.note })}</Text>
          )}
          {row.revertedFrom !== null && (
            <Text size="xs" c="dimmed">
              {t("history.revertedFrom", { version: row.revertedFrom })}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            <time dateTime={row.createdAt}>
              {t("history.createdAt", {
                value: formatDate(row.createdAt, locale),
              })}
            </time>
          </Text>
          {row.publishedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={row.publishedAt}>
                {t("history.publishedAt", {
                  value: formatDate(row.publishedAt, locale),
                })}
              </time>
            </Text>
          )}
          {row.deprecatedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={row.deprecatedAt}>
                {t("history.deprecatedAt", {
                  value: formatDate(row.deprecatedAt, locale),
                })}
              </time>
            </Text>
          )}
          {row.yankedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={row.yankedAt}>
                {t("history.yankedAt", {
                  value: formatDate(row.yankedAt, locale),
                })}
              </time>
            </Text>
          )}
        </Stack>
      ),
    },
    {
      key: "actions",
      header: t("history.columns.actions"),
      render: (row) => (
        <Group gap="xs" wrap="wrap">
          <Button
            type="button"
            size="xs"
            variant="subtle"
            aria-label={t("history.viewVersion", { version: row.version })}
            disabled={blocked}
            onClick={() => setSelectedVersion(row.version)}
          >
            {t("history.view")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="subtle"
            aria-label={t("history.exportVersion", { version: row.version })}
            loading={exportingVersion === row.version}
            disabled={blocked}
            onClick={() => void handleExport(row.version)}
          >
            {t("history.export")}
          </Button>
          {rollbackAllowed &&
            row.status === "published" &&
            row.version !== detail.publishedVersion && (
              <Button
                type="button"
                size="xs"
                variant="default"
                aria-label={t("history.rollbackVersion", {
                  version: row.version,
                })}
                loading={preparingRollback === row.version}
                disabled={blocked}
                onClick={() => void openRollback(row.version)}
              >
                {t("history.rollback")}
              </Button>
            )}
          {lifecycleAllowed && row.status === "published" && (
            <>
              <Button
                type="button"
                size="xs"
                variant="subtle"
                aria-label={
                  row.deprecatedAt
                    ? t("history.undeprecateVersion", {
                        version: row.version,
                      })
                    : t("history.deprecateVersion", { version: row.version })
                }
                disabled={blocked}
                onClick={() =>
                  void handleLifecycle(
                    row.version,
                    row.deprecatedAt ? "undeprecate" : "deprecate",
                  )
                }
              >
                {row.deprecatedAt
                  ? t("history.undeprecate")
                  : t("history.deprecate")}
              </Button>
              {!row.yankedAt && (
                <Button
                  type="button"
                  size="xs"
                  variant="subtle"
                  color="red"
                  aria-label={t("history.yankVersion", {
                    version: row.version,
                  })}
                  disabled={blocked}
                  onClick={() => void handleLifecycle(row.version, "yank")}
                >
                  {t("history.yank")}
                </Button>
              )}
            </>
          )}
        </Group>
      ),
    },
  ];

  const submitDisabled = blocked || !canSubmitNow || dirty;
  const submitReason =
    detail.reviewState === "pending"
      ? t("review.reason.reviewPending")
      : dirty
        ? t("review.reason.dirtySubmit")
        : undefined;
  const publishDisabled = blocked || dirty;
  const publishReason = dirty ? t("review.reason.dirtyPublish") : undefined;

  return (
    <Stack gap="lg">
      <FormSection id="versions-status" title={t("status.title")}>
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="xs">
            <Group gap="xs" wrap="wrap">
              {detail.publishedVersion === null ? (
                <StatusBadge kind="projection" value="unpublished" />
              ) : (
                <>
                  <Box w="max-content">
                    <StatusBadge kind="projection" value="published" />
                  </Box>
                  <Text size="sm" fw={500}>
                    {t("status.version", { version: detail.publishedVersion })}
                  </Text>
                </>
              )}
              {matchState && (
                <StatusBadge kind="projection" value={matchState} />
              )}
              <Text size="sm" c="dimmed">
                {t("status.draftVersion", { version: detail.draftVersion })}
              </Text>
            </Group>
            {detail.publishedAt && (
              <Text size="xs" c="dimmed">
                <time dateTime={detail.publishedAt}>
                  {t("status.publishedAt", {
                    value: formatDate(detail.publishedAt, locale),
                  })}
                </time>
              </Text>
            )}
            <Stack gap={4}>
              <Text size="sm">
                <Text span fw={600}>
                  {t("status.draftHash")}:
                </Text>{" "}
                <Text
                  span
                  ff="monospace"
                  size="xs"
                  style={{ wordBreak: "break-all" }}
                >
                  {detail.draftHash}
                </Text>
              </Text>
              <Text size="sm">
                <Text span fw={600}>
                  {t("status.publishedHash")}:
                </Text>{" "}
                {detail.publishedHash === null ? (
                  <Text span c="dimmed">
                    {t("status.notPublished")}
                  </Text>
                ) : (
                  <Text
                    span
                    ff="monospace"
                    size="xs"
                    style={{ wordBreak: "break-all" }}
                  >
                    {detail.publishedHash}
                  </Text>
                )}
              </Text>
            </Stack>
          </Stack>
        </Card>
      </FormSection>

      <FormSection id="versions-history" title={t("history.title")}>
        <DataTable
          caption={t("history.caption")}
          columns={versionColumns}
          rows={versions.data ?? []}
          getRowKey={(row) => String(row.version)}
          loading={versionsLoading}
          error={versionsError}
          onRetry={versions.reload}
          minWidth={720}
          empty={
            <Text size="sm" c="dimmed">
              {t("history.empty")}
            </Text>
          }
        />
        {versionError && (
          <Alert color="red" role="alert">
            <Text size="sm">{versionError}</Text>
          </Alert>
        )}
        {lifecycleError && (
          <Alert color="red" role="alert">
            <Text size="sm">{lifecycleError}</Text>
          </Alert>
        )}
        {selectedVersion !== undefined &&
          (versionResource.data !== undefined ? (
            <VersionDetailCard
              version={versionResource.data.version}
              previous={versionResource.data.previous}
              diff={versionResource.data.diff}
              currentPublished={detail.publishedVersion}
              usage={usage}
              versions={versions.data ?? []}
              onClose={() => setSelectedVersion(undefined)}
              onNavigate={onNavigate}
            />
          ) : versionResource.error !== undefined ? (
            <LoadState
              error={errorMessage(versionResource.error)}
              onRetry={versionResource.reload}
            />
          ) : (
            <LoadState />
          ))}
      </FormSection>

      <FormSection id="versions-review" title={t("review.title")}>
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            <Group gap="xs" wrap="wrap">
              {detail.reviewState ? (
                <StatusBadge kind="toolboxReview" value={detail.reviewState} />
              ) : (
                <Text size="sm" c="dimmed">
                  {t("review.none")}
                </Text>
              )}
            </Group>
            {detail.review ? (
              <ReviewRecordDetails record={detail.review} />
            ) : (
              <Text size="sm" c="dimmed">
                {t("review.noReview")}
              </Text>
            )}
          </Stack>
        </Card>

        {directPublish && (
          <Card withBorder padding="sm" radius="sm">
            <Stack gap="sm">
              <Text size="sm" fw={600}>
                {t("review.publishTitle")}
              </Text>
              <Text size="xs" c="dimmed">
                {t("review.publishHint")}
              </Text>
              <Stack gap={4}>
                {detail.publishedVersion === null ? (
                  <Text size="sm">
                    {t("review.firstPublish", { value: "0.1.0" })}
                  </Text>
                ) : computedBump ? (
                  <>
                    <Text size="sm">
                      {computedNextSemver
                        ? t("review.computedBumpNext", {
                            name: t(`bump.${computedBump}`),
                            value: computedNextSemver,
                          })
                        : t("review.computedBump", {
                            value: t(`bump.${computedBump}`),
                          })}
                    </Text>
                    <Select
                      label={t("review.bump")}
                      description={t("review.bumpHint")}
                      data={bumpsAtOrAbove(computedBump).map((bump) => ({
                        value: bump,
                        label:
                          publishedSummary === undefined
                            ? t(`bump.${bump}`)
                            : t("review.bumpOption", {
                                name: t(`bump.${bump}`),
                                value: bumpSemver(
                                  publishedSummary.semver,
                                  bump,
                                ),
                              }),
                      }))}
                      value={selectedBump ?? null}
                      onChange={(value) => {
                        if (value)
                          setBumpChoice({
                            key: bumpKey,
                            bump: Toolbox.Bump.parse(value),
                          });
                      }}
                      allowDeselect={false}
                      clearable={false}
                    />
                    {nextSemver && selectedBump !== computedBump && (
                      <Text size="xs" c="dimmed">
                        {t("review.raisedBump", { value: nextSemver })}
                      </Text>
                    )}
                  </>
                ) : publishDiff.error !== undefined ? (
                  <Text size="sm" c="red">
                    {t("review.bumpFailed")}
                  </Text>
                ) : (
                  <Text size="sm" c="dimmed">
                    {t("review.bumpLoading")}
                  </Text>
                )}
              </Stack>
              <Textarea
                label={t("review.publishNote")}
                value={publishNote}
                onChange={(event) => setPublishNote(event.currentTarget.value)}
                error={reviewIssues.note}
                maxLength={500}
                autosize
                minRows={2}
              />
              {publishReason && (
                <Text size="xs" c="dimmed">
                  {publishReason}
                </Text>
              )}
              <Group gap="sm">
                <Button
                  type="button"
                  loading={publishAction.pending}
                  disabled={publishDisabled}
                  onClick={() => void handlePublish()}
                >
                  {t("review.publish")}
                </Button>
              </Group>
            </Stack>
          </Card>
        )}

        {isAdmin(user) && !directPublish && !canDecide && (
          <Alert color="blue">
            <Text size="sm">
              {detail.reviewState === "pending"
                ? t("review.adminReviewHint")
                : t("review.adminNoReviewHint")}
            </Text>
          </Alert>
        )}
        {isAdmin(user) && !directPublish && canDecide && (
          <Alert color="blue">
            <Text size="sm">{t("review.adminReviewHint")}</Text>
          </Alert>
        )}

        {ownerContributor && (
          <Card withBorder padding="sm" radius="sm">
            <Stack gap="sm">
              <Text size="sm" fw={600}>
                {t("review.submitTitle")}
              </Text>
              <Text size="xs" c="dimmed">
                {t("review.submitHint")}
              </Text>
              <Textarea
                label={t("review.submitNote")}
                value={submitNote}
                onChange={(event) => setSubmitNote(event.currentTarget.value)}
                error={reviewIssues.note}
                maxLength={500}
                autosize
                minRows={2}
              />
              {submitReason && (
                <Text size="xs" c="dimmed">
                  {submitReason}
                </Text>
              )}
              <Group gap="sm">
                <Button
                  type="button"
                  variant="default"
                  loading={submitAction.pending}
                  disabled={submitDisabled}
                  onClick={() => void handleSubmit()}
                >
                  {t("review.submit")}
                </Button>
              </Group>
            </Stack>
          </Card>
        )}

        {!isAdmin(user) && !ownerContributor && (
          <Alert color="yellow">
            <Text size="sm">{t("review.ownerOnlyHint")}</Text>
          </Alert>
        )}

        {canDecide && detail.review && (
          <Card withBorder padding="sm" radius="sm">
            <Stack gap="sm">
              <Text size="sm" fw={600}>
                {t("review.decisionTitle")}
              </Text>
              <Text size="xs" c="dimmed">
                {t("review.decisionHint")}
              </Text>
              <Textarea
                label={t("review.decisionNote")}
                value={decisionNote}
                onChange={(event) => setDecisionNote(event.currentTarget.value)}
                error={reviewIssues.note}
                maxLength={500}
                autosize
                minRows={2}
              />
              <Group gap="sm">
                <Button
                  type="button"
                  color="green"
                  loading={approveAction.pending}
                  disabled={blocked}
                  onClick={() => void handleDecision("approve")}
                >
                  {t("review.approve")}
                </Button>
                <Button
                  type="button"
                  color="red"
                  variant="default"
                  loading={rejectAction.pending}
                  disabled={blocked}
                  onClick={() => void handleDecision("reject")}
                >
                  {t("review.reject")}
                </Button>
              </Group>
            </Stack>
          </Card>
        )}

        {reviewError && (
          <Alert color="red" title={t("review.failed")} role="alert">
            <Text size="sm">{reviewError}</Text>
          </Alert>
        )}

        <Stack gap="sm">
          <Text size="sm" fw={600}>
            {t("review.historyTitle")}
          </Text>
          {reviews.data === undefined && reviews.error !== undefined ? (
            <LoadState
              error={errorMessage(reviews.error)}
              onRetry={reviews.reload}
            />
          ) : reviews.data === undefined ? (
            <LoadState />
          ) : reviews.data.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("review.historyEmpty")}
            </Text>
          ) : (
            <Stack gap="sm">
              {reviews.data.map((record) => (
                <Card key={record.id} withBorder padding="sm" radius="sm">
                  <ReviewRecordDetails record={record} />
                </Card>
              ))}
            </Stack>
          )}
        </Stack>
      </FormSection>

      <ConfirmModal
        opened={rollbackTarget !== undefined}
        onClose={() => {
          setRollbackTarget(undefined);
          setRollbackError(undefined);
        }}
        onConfirm={handleRollback}
        title={
          rollbackTarget
            ? t("rollback.title", { version: rollbackTarget.version })
            : ""
        }
        confirmLabel={t("rollback.confirm")}
        pending={rollbackAction.pending}
      >
        {rollbackTarget && (
          <Stack gap="sm">
            <Text size="sm">
              {t("rollback.note", { target: rollbackTarget.version })}
            </Text>
            <Text size="sm" fw={600}>
              {t("rollback.impactTitle")}
            </Text>
            <RollbackImpactList
              impact={rollbackImpact(
                rollbackTarget.references,
                detail.publishedVersion,
                rollbackTarget.version,
              )}
              usage={usage}
              versions={versions.data ?? []}
              onNavigate={onNavigate}
            />
            {rollbackError && (
              <Alert color="red" role="alert">
                <Text size="sm">{rollbackError}</Text>
              </Alert>
            )}
          </Stack>
        )}
      </ConfirmModal>
    </Stack>
  );
}
