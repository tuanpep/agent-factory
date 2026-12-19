"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  List,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import {
  canApprove,
  canDirectPublish,
  canRollback,
  canSubmit,
  isAdmin,
  ownsToolbox,
} from "@/app/_lib/roles";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  conflictFromFailure,
  decideReviewInput,
  publishInput,
  rollbackInput,
  submitReviewInput,
} from "../../_lib/review";
import {
  diffVersions,
  hashMatchState,
  rollbackImpact,
  type FieldChange,
  type RollbackImpact,
} from "../../_lib/toolbox-diff";
import type { ExpectedVersions } from "../../_lib/toolbox-form";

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

function ReferenceList({
  entries,
  emptyText,
  onNavigate,
}: {
  entries: { reference: Toolbox.Reference; group: string }[];
  emptyText: string;
  onNavigate?: NavigateHandler;
}) {
  if (entries.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {emptyText}
      </Text>
    );
  }
  return (
    <List size="sm">
      {entries.map(({ reference, group }) => (
        <List.Item key={`${reference.agentID}:${reference.version}`}>
          <Anchor
            component={Link}
            href={`/agents/${reference.agentID}`}
            size="sm"
            onNavigate={onNavigate}
          >
            {reference.agentName}
          </Anchor>{" "}
          v{reference.version} · {group}
          {reference.tools.length > 0 ? ` · ${reference.tools.join(", ")}` : ""}
        </List.Item>
      ))}
    </List>
  );
}

function VersionDetailCard({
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
  onNavigate,
}: {
  impact: RollbackImpact;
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
      onNavigate={onNavigate}
    />
  );
}

export function VersionsPanel(props: VersionsPanelProps) {
  const t = useTranslations("Toolboxes.versions");
  if (!props.detail) {
    return (
      <FormSection
        id="versions"
        title={t("title")}
        description={t("description")}
      >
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
  const loadVersions = useCallback(() => client.toolbox.versions(id), [id]);
  const loadReviews = useCallback(() => client.toolbox.reviews(id), [id]);
  const versions = useResource(`toolbox:${id}:versions`, loadVersions);
  const reviews = useResource(`toolbox:${id}:reviews`, loadReviews);

  const [selectedVersion, setSelectedVersion] = useState<number>();
  const loadSelected = useCallback(async () => {
    if (selectedVersion === undefined) return undefined;
    const [version, previous] = await Promise.all([
      client.toolbox.version(id, selectedVersion),
      selectedVersion > 1
        ? client.toolbox.version(id, selectedVersion - 1)
        : Promise.resolve(undefined),
    ]);
    return { version, previous };
  }, [id, selectedVersion]);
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

  const [publishNote, setPublishNote] = useState("");
  const [submitNote, setSubmitNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [reviewIssues, setReviewIssues] = useState<Issues>({});
  const [reviewError, setReviewError] = useState<string>();
  const [versionError, setVersionError] = useState<string>();
  const [rollbackTarget, setRollbackTarget] = useState<Toolbox.VersionDetail>();
  const [preparingRollback, setPreparingRollback] = useState<number>();
  const [rollbackError, setRollbackError] = useState<string>();
  const [decisionTarget, setDecisionTarget] = useState<"approve" | "reject">();

  const directPublish = canDirectPublish(user, detail);
  const rollbackAllowed = canRollback(user, detail);
  const ownerContributor = !isAdmin(user) && ownsToolbox(user, detail.ownerID);
  const canSubmitNow = canSubmit(user, detail);
  const canDecide = detail.review !== null && canApprove(user, detail.review);
  const blocked =
    busy ||
    publishAction.pending ||
    submitAction.pending ||
    approveAction.pending ||
    rejectAction.pending ||
    rollbackAction.pending ||
    preparingRollback !== undefined;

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

  function applyLocalIssues(issues: Issues, anchor?: string) {
    setReviewIssues(issues);
    const messages = Object.values(issues);
    setReviewError(issues.note ? undefined : messages.join(" "));
    if (issues.note && anchor) {
      document.getElementById(anchor)?.focus();
    }
  }

  async function handlePublish() {
    const found = publishInput(publishNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("publishNote"));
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
    onDetailChange(done.value);
  }

  async function handleSubmit() {
    const found = submitReviewInput(submitNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("submitNote"));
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

  function openDecision(kind: "approve" | "reject") {
    const found = decideReviewInput(decisionNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("decisionNote"));
      return;
    }
    setReviewIssues({});
    setReviewError(undefined);
    setDecisionTarget(kind);
  }

  function handleDecisionFailure(cause: unknown): boolean {
    const conflict = conflictFromFailure(cause);
    if (conflict) {
      setReviewIssues({});
      setReviewError(undefined);
      onConflict(conflict);
      return true;
    }
    handleActionFailure(cause);
    return false;
  }

  async function handleDecision(): Promise<boolean> {
    const review = detail.review;
    const kind = decisionTarget;
    if (!review || !kind) return true;
    const found = decideReviewInput(decisionNote, expected);
    if ("issues" in found) {
      applyLocalIssues(found.issues, fieldAnchorId("decisionNote"));
      return false;
    }
    setReviewIssues({});
    setReviewError(undefined);
    if (kind === "approve") {
      const done = await approveAction.runDetailed(() =>
        client.toolbox.approve(id, review.id, found.input),
      );
      if ("failure" in done) return handleDecisionFailure(done.failure);
      setDecisionNote("");
      onDetailChange(done.value);
      return true;
    }
    const done = await rejectAction.runDetailed(() =>
      client.toolbox.reject(id, review.id, found.input),
    );
    if ("failure" in done) return handleDecisionFailure(done.failure);
    setDecisionNote("");
    onReviewChange(done.value);
    return true;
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
        <Text size="sm" fw={500}>
          {t("history.versionLabel", { version: row.version })}
        </Text>
      ),
    },
    {
      key: "status",
      header: t("history.columns.status"),
      render: (row) => (
        <Badge
          variant="light"
          color={row.status === "published" ? "green" : "gray"}
        >
          {t(`history.status.${row.status}`)}
        </Badge>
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
      <FormSection
        id="versions-status"
        title={t("status.title")}
        description={t("status.description")}
      >
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="xs">
            <Group gap="xs" wrap="wrap">
              {detail.publishedVersion === null ? (
                <StatusBadge kind="projection" value="unpublished" />
              ) : (
                <>
                  <StatusBadge kind="projection" value="published" />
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

      <FormSection
        id="versions-history"
        title={t("history.title")}
        description={t("history.description")}
      >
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
        {selectedVersion !== undefined &&
          (versionResource.data !== undefined ? (
            <VersionDetailCard
              version={versionResource.data.version}
              previous={versionResource.data.previous}
              currentPublished={detail.publishedVersion}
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

      <FormSection
        id="versions-review"
        title={t("review.title")}
        description={t("review.description")}
      >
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
              <Textarea
                id={fieldAnchorId("publishNote")}
                label={t("review.publishNote")}
                value={publishNote}
                onChange={(event) => setPublishNote(event.currentTarget.value)}
                error={reviewIssues.note}
                errorProps={{ role: "alert" }}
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
                id={fieldAnchorId("submitNote")}
                label={t("review.submitNote")}
                value={submitNote}
                onChange={(event) => setSubmitNote(event.currentTarget.value)}
                error={reviewIssues.note}
                errorProps={{ role: "alert" }}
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
                id={fieldAnchorId("decisionNote")}
                label={t("review.decisionNote")}
                value={decisionNote}
                onChange={(event) => setDecisionNote(event.currentTarget.value)}
                error={reviewIssues.note}
                errorProps={{ role: "alert" }}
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
                  onClick={() => openDecision("approve")}
                >
                  {t("review.approve")}
                </Button>
                <Button
                  type="button"
                  color="red"
                  variant="default"
                  loading={rejectAction.pending}
                  disabled={blocked}
                  onClick={() => openDecision("reject")}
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
      <ConfirmModal
        opened={decisionTarget !== undefined}
        onClose={() => setDecisionTarget(undefined)}
        onConfirm={handleDecision}
        title={
          decisionTarget === "approve"
            ? t("review.approveTitle")
            : decisionTarget === "reject"
              ? t("review.rejectTitle")
              : ""
        }
        confirmLabel={
          decisionTarget === "approve"
            ? t("review.approve")
            : t("review.reject")
        }
        color={decisionTarget === "approve" ? "green" : "red"}
        pending={approveAction.pending || rejectAction.pending}
      >
        {decisionTarget && detail.review && (
          <Stack gap="sm">
            <Text size="sm">
              {decisionTarget === "approve"
                ? t("review.approveBody", {
                    version: detail.review.version,
                  })
                : t("review.rejectBody")}
            </Text>
            {reviewError && (
              <Alert color="red" role="alert">
                <Text size="sm">{reviewError}</Text>
              </Alert>
            )}
          </Stack>
        )}
      </ConfirmModal>
    </Stack>
  );
}
