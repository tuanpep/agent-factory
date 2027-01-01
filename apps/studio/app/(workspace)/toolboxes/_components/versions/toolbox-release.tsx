"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useLocale, useTranslations } from "next-intl";
import {
  ApprovalBlockNote,
  useApprovalBlock,
} from "@/app/_components/approval-block";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { ReleaseDiff } from "@/app/_components/release/diff";
import {
  ReleaseTimeline,
  type RowAction,
  type TimelineEntry,
} from "@/app/_components/release/timeline";
import { useReadOnlyHint } from "@/app/_components/auth/admin-only";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import {
  canApprove,
  canDirectPublish,
  canManageToolbox,
  canRollback,
  isAdmin,
  ownsToolbox,
} from "@/app/_lib/roles";
import { mayBuild } from "@/app/_lib/workspace-scope";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  conflictFromFailure,
  decideReviewInput,
  rollbackInput,
} from "../../_lib/review";
import { manifestApi } from "../../_lib/manifest-api";
import {
  deprecateVersion,
  diff as fetchDiff,
  undeprecateVersion,
  yankVersion,
} from "../../_lib/toolbox-api";
import { hashMatchState, rollbackImpact } from "../../_lib/toolbox-diff";
import type { ExpectedVersions } from "../../_lib/toolbox-form";
import { usageEntries } from "../../_lib/version-usage";
import { loadToolboxDiff } from "./load-diff";
import {
  formatDate,
  lifecycleColor,
  RollbackImpactList,
  VersionDetailCard,
  type NavigateHandler,
} from "./version-detail";

export type ToolboxReleaseProps = {
  detail?: Toolbox.Detail;
  user: Auth.User;
  expected: ExpectedVersions;
  dirty: boolean;
  busy?: boolean;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
  onNavigate?: NavigateHandler;
  /** Publishing and submitting when the header is not already offering them. */
  draftActions?: RowAction[];
};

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

/** A toolbox's versions, review and rollback on the shared timeline. */
export function ToolboxRelease(props: ToolboxReleaseProps) {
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
  return <SavedRelease {...props} detail={props.detail} />;
}

function SavedRelease(props: ToolboxReleaseProps & { detail: Toolbox.Detail }) {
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
    draftActions = [],
  } = props;
  const t = useTranslations("Toolboxes.versions");
  const tRelease = useTranslations("Release");
  const locale = useLocale();
  const id = detail.id;
  const directPublish = canDirectPublish(user, detail);
  const lifecycleAllowed = canManageToolbox(user, detail.ownerID);
  const rollbackAllowed = canRollback(user, detail);
  const ownerContributor = !isAdmin(user) && ownsToolbox(user, detail.ownerID);
  const submitHint = useReadOnlyHint(user, t("review.submitHint"));
  const ownerOnlyHint = useReadOnlyHint(user, t("review.ownerOnlyHint"));
  const canDecide = detail.review !== null && canApprove(user, detail.review);
  const approvalBlock = useApprovalBlock(canDecide ? detail.review?.id : undefined);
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

  const approveAction = useAction();
  const rejectAction = useAction();
  const rollbackAction = useAction();
  const lifecycleAction = useAction();

  const [decisionNote, setDecisionNote] = useState("");
  const [reviewIssues, setReviewIssues] = useState<Issues>({});
  const [reviewError, setReviewError] = useState<string>();
  const [versionError, setVersionError] = useState<string>();
  const [rollbackTarget, setRollbackTarget] = useState<Toolbox.VersionDetail>();
  const [preparingRollback, setPreparingRollback] = useState<number>();
  const [rollbackError, setRollbackError] = useState<string>();
  const [exportingVersion, setExportingVersion] = useState<number>();
  const [lifecycleError, setLifecycleError] = useState<string>();
  const [yankTarget, setYankTarget] = useState<number>();
  const loadDiff = useCallback(
    (from: number, to: number) => loadToolboxDiff(id, from, to),
    [id],
  );
  const usage = usageEntries(id, agents.data ?? [], versions.data ?? []);
  const blocked =
    busy ||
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

  const published = (versions.data ?? [])
    .filter((entry) => entry.status === "published")
    .map((entry) => entry.version)
    .toSorted((a, b) => a - b);

  /** What may be done to one version: a rollback publishes it again as a new patch version. */
  function actionsOf(row: Toolbox.VersionSummary): RowAction[] {
    const version = row.version;
    const lifecycle = (
      action: "deprecate" | "undeprecate" | "yank",
      color?: string,
    ): RowAction => ({
      key: action,
      label: t(`history.${action}Version`, { version }),
      color,
      disabled: blocked,
      // Removing cannot be undone, so it asks first.
      onClick: () =>
        action === "yank"
          ? setYankTarget(version)
          : void handleLifecycle(version, action),
    });
    return [
      {
        key: "view",
        label: t("history.viewVersion", { version }),
        disabled: blocked,
        onClick: () => setSelectedVersion(version),
      },
      ...(rollbackAllowed &&
      row.status === "published" &&
      version !== detail.publishedVersion
        ? [
            {
              key: "rollback",
              label: t("history.rollbackVersion", { version }),
              disabled: blocked,
              onClick: () => void openRollback(version),
            },
          ]
        : []),
      {
        key: "export",
        label: t("history.exportVersion", { version }),
        disabled: blocked,
        onClick: () => void handleExport(version),
      },
      ...(lifecycleAllowed && row.status === "published"
        ? [
            lifecycle(row.deprecatedAt ? "undeprecate" : "deprecate"),
            ...(row.yankedAt ? [] : [lifecycle("yank", "red")]),
          ]
        : []),
    ];
  }

  const entries: TimelineEntry[] = (versions.data ?? [])
    .toSorted((a, b) => b.version - a.version)
    .map((row) => ({
      key: String(row.version),
      title: `${row.semver} · ${t("history.buildLabel", { version: row.version })}`,
      live: row.version === detail.publishedVersion,
      badges: [
        {
          label: t(`history.status.${row.status}`),
          color: lifecycleColor(row.status, row.deprecatedAt, row.yankedAt),
        },
        ...(row.deprecatedAt
          ? [{ label: t("badges.deprecated"), color: "orange" }]
          : []),
        ...(row.yankedAt ? [{ label: t("badges.yanked"), color: "red" }] : []),
      ],
      note: row.note ? t("history.note", { value: row.note }) : undefined,
      meta: (
        <Group gap="xs">
          {row.revertedFrom !== null && (
            <span>
              {t("history.revertedFrom", { version: row.revertedFrom })}
            </span>
          )}
          {(
            [
              ["createdAt", row.createdAt],
              ["publishedAt", row.publishedAt],
              ["deprecatedAt", row.deprecatedAt],
              ["yankedAt", row.yankedAt],
            ] as const
          ).map(
            ([key, value]) =>
              value && (
                <time key={key} dateTime={value}>
                  {t(`history.${key}`, { value: formatDate(value, locale) })}
                </time>
              ),
          )}
        </Group>
      ),
      details: (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {tRelease("hash")}: {row.hash}
        </Text>
      ),
      actions: actionsOf(row),
    }));

  const submitReason =
    detail.reviewState === "pending"
      ? t("review.reason.reviewPending")
      : dirty
        ? t("review.reason.dirtySubmit")
        : undefined;

  return (
    <Stack gap="lg">
      {[versionError, lifecycleError].map(
        (message) =>
          message && (
            <Alert key={message} color="red" role="alert">
              <Text size="sm">{message}</Text>
            </Alert>
          ),
      )}
      <ReleaseTimeline
        draft={{
          summary: (
            <Group gap="xs">
              {detail.publishedVersion === null ? (
                <StatusBadge kind="projection" value="unpublished" />
              ) : (
                <>
                  <StatusBadge kind="projection" value="published" />
                  <span>
                    {t("status.version", { version: detail.publishedVersion })}
                  </span>
                </>
              )}
              {matchState && (
                <StatusBadge kind="projection" value={matchState} />
              )}
              <span>
                {t("status.draftVersion", { version: detail.draftVersion })}
              </span>
              {detail.publishedAt && (
                <time dateTime={detail.publishedAt}>
                  {t("status.publishedAt", {
                    value: formatDate(detail.publishedAt, locale),
                  })}
                </time>
              )}
            </Group>
          ),
          details: (
            <Stack gap={4}>
              <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
                {t("status.draftHash")}: {detail.draftHash}
              </Text>
              <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
                {t("status.publishedHash")}:{" "}
                {detail.publishedHash ?? t("status.notPublished")}
              </Text>
            </Stack>
          ),
          actions: draftActions,
          children: (
            <>
              {detail.review && (
                <Card withBorder padding="sm" radius="sm">
                  <ReviewRecordDetails record={detail.review} />
                </Card>
              )}
              {isAdmin(user) && !directPublish && (
                <Text size="sm">
                  {detail.reviewState === "pending"
                    ? t("review.adminReviewHint")
                    : t("review.adminNoReviewHint")}
                </Text>
              )}
              {ownerContributor && (
                <Text size="sm">
                  {mayBuild(user) ? (submitReason ?? submitHint) : submitHint}
                </Text>
              )}
              {!isAdmin(user) && !ownerContributor && (
                <Text size="sm">{ownerOnlyHint}</Text>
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
                      onChange={(event) =>
                        setDecisionNote(event.currentTarget.value)
                      }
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
                        disabled={blocked || approvalBlock !== undefined}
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
                    <ApprovalBlockNote reason={approvalBlock} />
                  </Stack>
                </Card>
              )}

              {reviewError && (
                <Alert color="red" title={t("review.failed")} role="alert">
                  <Text size="sm">{reviewError}</Text>
                </Alert>
              )}
            </>
          ),
        }}
        entries={entries}
        loading={versionsLoading}
        error={versionsError}
        onRetry={versions.reload}
        empty={t("history.empty")}
      />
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
      <ReleaseDiff
        cacheKey={`toolbox:${id}:diff`}
        versions={published}
        load={loadDiff}
      />
      <FormSection id="versions-review" title={t("review.historyTitle")}>
        <Stack gap="sm">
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
        opened={yankTarget !== undefined}
        onClose={() => setYankTarget(undefined)}
        onConfirm={() => handleLifecycle(yankTarget!, "yank")}
        title={t("history.yankConfirm.title", { version: yankTarget ?? 0 })}
        confirmLabel={t("history.yankConfirm.confirm")}
      >
        {t("history.yankConfirm.body")}
      </ConfirmModal>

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
