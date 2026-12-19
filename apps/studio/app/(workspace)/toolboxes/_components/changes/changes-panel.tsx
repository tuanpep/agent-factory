"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  List,
  Modal,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState, type FormEvent } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { fieldLabel, type Issues } from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import type { RoleUser } from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  canDecideChange,
  canEditChange,
  canRebaseChange,
  changeConflictFromFailure,
  classifyBump,
  decideChangeInput,
  openChangeInput,
  rebaseChangeInput,
  reviewStale,
  submitChangeInput,
  updateChangeInput,
  type Bump,
} from "../../_lib/change-requests";
import { canMaintainToolbox } from "../../_lib/settings";
import { diffSpecs } from "../../_lib/toolbox-diff";

const STATE_COLORS: Record<ToolboxReview.ChangeState, string> = {
  open: "gray",
  submitted: "blue",
  approved: "green",
  rejected: "red",
  superseded: "yellow",
};

const BUMP_COLORS: Record<Bump, string> = {
  major: "red",
  minor: "blue",
  patch: "green",
  none: "gray",
};

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function ChangeStateBadge({ state }: { state: ToolboxReview.ChangeState }) {
  const t = useTranslations("Toolboxes.changes");
  return (
    <Badge variant="light" color={STATE_COLORS[state]}>
      {t(`states.${state}`)}
    </Badge>
  );
}

function OpenChangeForm({
  toolboxID,
  versions,
  defaultBase,
  onOpened,
  onCancel,
}: {
  toolboxID: string;
  versions: Toolbox.VersionSummary[];
  defaultBase: number;
  onOpened: (change: Toolbox.ChangeRequest) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Toolboxes.changes.openForm");
  const [baseVersion, setBaseVersion] = useState(String(defaultBase));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();
  const action = useAction();
  const published = versions
    .filter((entry) => entry.status === "published")
    .map((entry) => ({
      value: String(entry.version),
      label: `v${entry.version}`,
    }));
  const options =
    published.length > 0
      ? published
      : [{ value: String(defaultBase), label: `v${defaultBase}` }];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (action.pending) return;
    const found = openChangeInput(Number(baseVersion), title, description);
    if ("issues" in found) {
      setIssues(found.issues);
      setFailure(undefined);
      return;
    }
    setIssues({});
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      client.toolbox.openChange(toolboxID, found.input),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setIssues(mapped.issues);
      setFailure(mapped.message);
      return;
    }
    onOpened(done.value);
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="md">
        <Select
          label={t("baseVersion")}
          data={options}
          value={baseVersion}
          onChange={(value) => {
            if (value !== null) setBaseVersion(value);
          }}
          error={issues.baseVersion}
          disabled={action.pending}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
        <TextInput
          label={t("title")}
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          error={issues.title}
          disabled={action.pending}
          autoComplete="off"
        />
        <Textarea
          label={t("description")}
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
          error={issues.description}
          minRows={2}
          disabled={action.pending}
        />
        {failure && (
          <Alert color="red" role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button
            type="button"
            variant="default"
            onClick={onCancel}
            disabled={action.pending}
          >
            {t("cancel")}
          </Button>
          <Button type="submit" loading={action.pending}>
            {t("submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function EditChangeForm({
  toolboxID,
  change,
  onSaved,
  onCancel,
}: {
  toolboxID: string;
  change: Toolbox.ChangeRequest;
  onSaved: (change: Toolbox.ChangeRequest) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Toolboxes.changes.edit");
  const [title, setTitle] = useState(change.title);
  const [specText, setSpecText] = useState(
    JSON.stringify(change.spec, null, 2),
  );
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();
  const action = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (action.pending) return;
    let spec: unknown;
    try {
      spec = JSON.parse(specText);
    } catch {
      setIssues({ spec: t("invalidSpec") });
      setFailure(undefined);
      return;
    }
    const found = updateChangeInput(
      spec,
      change.revision,
      title,
      change.spec.description,
    );
    if ("issues" in found) {
      setIssues(found.issues);
      setFailure(undefined);
      return;
    }
    setIssues({});
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      client.toolbox.updateChange(toolboxID, change.id, found.input),
    );
    if ("failure" in done) {
      const conflict = changeConflictFromFailure(done.failure);
      if (conflict) {
        setIssues(conflict.issues);
        setFailure(errorMessage(done.failure));
        if (conflict.current) onSaved(conflict.current);
        return;
      }
      const mapped = mapError(done.failure);
      setIssues(mapped.issues);
      setFailure(mapped.message);
      return;
    }
    onSaved(done.value);
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="md">
        <TextInput
          label={t("titleField")}
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          error={issues.title}
          disabled={action.pending}
          autoComplete="off"
        />
        <Textarea
          label={t("spec")}
          description={t("specHint")}
          value={specText}
          onChange={(event) => setSpecText(event.currentTarget.value)}
          error={issues.spec ?? issues.prefix ?? issues.name}
          minRows={12}
          disabled={action.pending}
          spellCheck={false}
          styles={{
            input: {
              fontFamily: "var(--mantine-font-family-monospace)",
              fontSize: "var(--mantine-font-size-xs)",
            },
          }}
        />
        {failure && (
          <Alert color="red" role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button
            type="button"
            variant="default"
            onClick={onCancel}
            disabled={action.pending}
          >
            {t("cancel")}
          </Button>
          <Button type="submit" loading={action.pending}>
            {t("submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function CheckList({
  checks,
  canConfirm,
  onConfirm,
  confirming,
  onRun,
  running,
}: {
  checks: Toolbox.Check[];
  canConfirm: boolean;
  onConfirm: () => void;
  confirming: boolean;
  onRun: () => void;
  running: boolean;
}) {
  const t = useTranslations("Toolboxes.changes.checks");
  const locale = useLocale();
  const pendingToken = checks
    .flatMap((check) => check.tests)
    .find(
      (entry) => entry.confirmationRequired && entry.result?.confirmationToken,
    )?.result?.confirmationToken;
  return (
    <Stack gap="sm">
      <Group gap="sm" wrap="wrap">
        <Button
          type="button"
          variant="default"
          loading={running}
          disabled={running || confirming}
          onClick={onRun}
        >
          {t("run")}
        </Button>
      </Group>
      {pendingToken && (
        <Alert color="yellow" role="status">
          <Stack gap="sm">
            <Text size="sm">{t("confirmationRequired")}</Text>
            {canConfirm ? (
              <Button
                type="button"
                size="xs"
                w="fit-content"
                loading={confirming}
                disabled={running || confirming}
                onClick={onConfirm}
              >
                {t("confirm")}
              </Button>
            ) : (
              <Text size="xs" c="dimmed">
                {t("confirmMaintainerOnly")}
              </Text>
            )}
          </Stack>
        </Alert>
      )}
      {checks.map((check) => (
        <Card
          key={`${check.kind}:${check.revision}`}
          withBorder
          padding="sm"
          radius="sm"
        >
          <Stack gap="xs">
            <Group gap="xs" wrap="wrap">
              <Text size="sm" fw={600}>
                {t(`kinds.${check.kind}`)}
              </Text>
              <Badge
                variant="light"
                color={check.state === "passed" ? "green" : "red"}
              >
                {t(`states.${check.state}`)}
              </Badge>
              <Text size="xs" c="dimmed">
                {t("revision", { value: check.revision })}
              </Text>
              <Text
                size="xs"
                c="dimmed"
                component="time"
                dateTime={check.createdAt}
              >
                {formatDate(check.createdAt, locale)}
              </Text>
            </Group>
            {check.errors.length > 0 && (
              <List size="sm" spacing={2}>
                {check.errors.map((error, index) => (
                  <List.Item key={`${error.path.join(".")}:${index}`}>
                    {fieldLabel(error.path.map(String).join("."))}:{" "}
                    {error.message}
                  </List.Item>
                ))}
              </List>
            )}
            {check.warnings.length > 0 && (
              <List size="sm" spacing={2}>
                {check.warnings.map((warning, index) => (
                  <List.Item key={`${warning.path.join(".")}:${index}`}>
                    <Text
                      span
                      c={warning.severity === "error" ? "red" : "dimmed"}
                    >
                      {fieldLabel(warning.path.map(String).join("."))}
                    </Text>
                    : {warning.message}
                  </List.Item>
                ))}
              </List>
            )}
            {check.kind === "test" && check.tests.length > 0 && (
              <Stack gap="xs">
                {check.tests.map((entry) => (
                  <Card key={entry.index} withBorder padding="xs" radius="sm">
                    <Stack gap={2}>
                      <Group gap="xs" wrap="wrap">
                        <Text size="sm" fw={500}>
                          {entry.operation}
                        </Text>
                        <Badge
                          variant="light"
                          color={entry.passed ? "green" : "red"}
                        >
                          {entry.passed
                            ? t("testPassed")
                            : entry.confirmationRequired
                              ? t("testConfirmationRequired")
                              : t("testFailed")}
                        </Badge>
                      </Group>
                      {entry.error && (
                        <Text size="sm" c="red">
                          {entry.error}
                        </Text>
                      )}
                      {entry.result?.output && (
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
                          {entry.result.output}
                        </Text>
                      )}
                    </Stack>
                  </Card>
                ))}
              </Stack>
            )}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

/** Open change requests with diff, computed bump, checks and rebase conflict handling. */
export function ChangesPanel({
  detail,
  user,
  onDetailChange,
}: {
  detail: Toolbox.Detail;
  user: RoleUser;
  onDetailChange: (detail: Toolbox.Detail) => void;
}) {
  const t = useTranslations("Toolboxes.changes");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const id = detail.id;
  const maintainers = useMemo(
    () =>
      detail.maintainers && detail.maintainers.length > 0
        ? detail.maintainers.map((entry) => entry.id)
        : detail.ownerID === null
          ? []
          : [detail.ownerID],
    [detail.maintainers, detail.ownerID],
  );
  const canMaintain = canMaintainToolbox(user, detail);

  const loadChanges = useCallback(() => client.toolbox.changes(id), [id]);
  const changes = useResource(`toolbox:${id}:changes`, loadChanges);
  const loadVersions = useCallback(() => client.toolbox.versions(id), [id]);
  const versions = useResource(`toolbox:${id}:versions`, loadVersions);

  const paramChangeID = searchParams.get("change") ?? undefined;
  const [pickedID, setPickedID] = useState<string | undefined>();
  const selectedID = pickedID ?? paramChangeID;

  const selected = useMemo(
    () => changes.data?.find((entry) => entry.id === selectedID),
    [changes.data, selectedID],
  );
  const baseVersion = selected?.baseVersion;
  const loadBase = useCallback(
    () =>
      baseVersion === undefined
        ? Promise.resolve(undefined)
        : client.toolbox.version(id, baseVersion),
    [baseVersion, id],
  );
  const base = useResource(
    baseVersion === undefined
      ? `toolbox:${id}:version:none`
      : `toolbox:${id}:version:${baseVersion}`,
    loadBase,
  );

  const [openOpened, setOpenOpened] = useState(false);
  const [editTarget, setEditTarget] = useState<Toolbox.ChangeRequest>();
  const [submitNote, setSubmitNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [formIssues, setFormIssues] = useState<Issues>({});
  const [actionError, setActionError] = useState<string>();
  const [checksByKey, setChecksByKey] = useState<
    Record<string, Toolbox.Check[]>
  >({});
  const [checkError, setCheckError] = useState<string>();
  const checksAction = useAction();
  const confirmAction = useAction();
  const submitAction = useAction();
  const approveAction = useAction();
  const rejectAction = useAction();
  const rebaseAction = useAction();
  const editRefreshing = useAction();

  function selectChange(changeID: string) {
    setPickedID(changeID);
    setSubmitNote("");
    setDecisionNote("");
    setFormIssues({});
    setActionError(undefined);
    setCheckError(undefined);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "changes");
    const query = writeParam(params, "change", changeID);
    router.replace(withQuery(pathname, query), { scroll: false });
  }

  function refreshAfterChange() {
    invalidate(`toolbox:${id}:changes`);
    invalidate("review.queue");
    invalidate("toolbox.list");
    changes.reload();
  }

  function handleFailure(cause: unknown, keepSelection = false) {
    const conflict = changeConflictFromFailure(cause);
    if (conflict) {
      setFormIssues(conflict.issues);
      setActionError(errorMessage(cause));
      if (conflict.current && !keepSelection) {
        setPickedID(conflict.current.id);
      }
      refreshAfterChange();
      return;
    }
    const mapped = mapError(cause);
    setFormIssues(mapped.issues);
    setActionError(mapped.message);
  }

  async function handleSubmitChange() {
    if (!selected || submitAction.pending) return;
    const found = submitChangeInput(submitNote, selected.revision);
    if ("issues" in found) {
      setFormIssues(found.issues);
      setActionError(undefined);
      return;
    }
    setFormIssues({});
    setActionError(undefined);
    const done = await submitAction.runDetailed(() =>
      client.toolbox.submitChange(id, selected.id, found.input),
    );
    if ("failure" in done) {
      handleFailure(done.failure, true);
      return;
    }
    setSubmitNote("");
    refreshAfterChange();
  }

  async function handleDecision(kind: "approve" | "reject") {
    if (!selected || approveAction.pending || rejectAction.pending) return;
    const found = decideChangeInput(decisionNote, selected.revision);
    if ("issues" in found) {
      setFormIssues(found.issues);
      setActionError(undefined);
      return;
    }
    setFormIssues({});
    setActionError(undefined);
    const action = kind === "approve" ? approveAction : rejectAction;
    const done = await action.runDetailed(() =>
      kind === "approve"
        ? client.toolbox.approveChange(id, selected.id, found.input)
        : client.toolbox.rejectChange(id, selected.id, found.input),
    );
    if ("failure" in done) {
      handleFailure(done.failure, true);
      return;
    }
    setDecisionNote("");
    refreshAfterChange();
    if (kind === "approve") {
      invalidate(`toolbox:${id}`);
      const refreshed = await editRefreshing.runDetailed(() =>
        client.toolbox.get(id),
      );
      if ("value" in refreshed) onDetailChange(refreshed.value);
    }
  }

  async function handleRebase() {
    if (!selected || rebaseAction.pending) return;
    const found = rebaseChangeInput(selected.revision);
    if ("issues" in found) {
      setFormIssues(found.issues);
      setActionError(undefined);
      return;
    }
    setFormIssues({});
    setActionError(undefined);
    const done = await rebaseAction.runDetailed(() =>
      client.toolbox.rebaseChange(id, selected.id, found.input),
    );
    if ("failure" in done) {
      handleFailure(done.failure, true);
      return;
    }
    refreshAfterChange();
  }

  async function handleRunChecks() {
    if (!selected || checksAction.pending) return;
    const key = `${selected.id}:${selected.revision}`;
    setCheckError(undefined);
    const done = await checksAction.runDetailed(() =>
      client.toolbox.runChecks(id, selected.id),
    );
    if ("failure" in done) {
      setCheckError(mapError(done.failure).message);
      return;
    }
    setChecksByKey((current) => ({ ...current, [key]: done.value }));
  }

  async function handleConfirmChecks() {
    if (!selected || confirmAction.pending) return;
    const key = `${selected.id}:${selected.revision}`;
    const entry = checksByKey[key] ?? [];
    const token = entry
      .flatMap((check) => check.tests)
      .find(
        (test) => test.confirmationRequired && test.result?.confirmationToken,
      )?.result?.confirmationToken;
    if (!token) return;
    setCheckError(undefined);
    const done = await confirmAction.runDetailed(() =>
      client.toolbox.runChecks(id, selected.id, {
        confirm: true,
        confirmationToken: token,
      }),
    );
    if ("failure" in done) {
      setCheckError(mapError(done.failure).message);
      return;
    }
    setChecksByKey((current) => ({ ...current, [key]: done.value }));
  }

  const diff = useMemo(
    () =>
      base.data && selected ? diffSpecs(base.data.spec, selected.spec) : [],
    [base.data, selected],
  );
  const bump =
    base.data && selected
      ? classifyBump(base.data.spec, selected.spec)
      : undefined;
  const checkKey = selected ? `${selected.id}:${selected.revision}` : undefined;
  const selectedChecks = checkKey ? (checksByKey[checkKey] ?? []) : [];

  const columns: DataTableColumn<Toolbox.ChangeRequest>[] = [
    {
      key: "change",
      header: t("columns.change"),
      render: (row) => (
        <Stack gap={2}>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            px={0}
            h="auto"
            aria-label={t("selectLabel", {
              name: row.title || t("untitled"),
            })}
            onClick={() => selectChange(row.id)}
          >
            {row.title || t("untitled")}
          </Button>
          <Text size="xs" c="dimmed">
            {t("author", { name: row.authorName })}
          </Text>
        </Stack>
      ),
    },
    {
      key: "base",
      header: t("columns.base"),
      render: (row) => (
        <Text size="sm">
          {t("versionAndRevision", {
            version: row.baseVersion,
            value: row.revision,
          })}
        </Text>
      ),
    },
    {
      key: "state",
      header: t("columns.state"),
      render: (row) => <ChangeStateBadge state={row.state} />,
    },
    {
      key: "updated",
      header: t("columns.updated"),
      render: (row) => (
        <Text size="sm" component="time" dateTime={row.updatedAt}>
          {formatDate(row.updatedAt, locale)}
        </Text>
      ),
    },
  ];

  const canOpen = detail.publishedVersion !== null;
  const selectedState = selected?.state;
  const isAuthor = selected ? selected.authorID === user.id : false;
  const outdated =
    selected !== undefined &&
    detail.publishedVersion !== null &&
    selected.baseVersion !== detail.publishedVersion;
  const conflicts = selected?.conflicts ?? [];
  const canDecideHere =
    selected !== undefined && canDecideChange(user, selected, maintainers);
  const stale = selected !== undefined && reviewStale(selected);
  const canSubmit =
    selected !== undefined &&
    isAuthor &&
    (selectedState === "open" ||
      selectedState === "rejected" ||
      (selectedState === "submitted" && stale));

  return (
    <Stack gap="lg">
      <FormSection
        id="changes-list"
        title={t("listTitle")}
        description={t("description")}
      >
        <Group gap="sm" wrap="wrap">
          <Button
            type="button"
            onClick={() => setOpenOpened(true)}
            disabled={!canOpen}
            title={!canOpen ? t("needsPublished") : undefined}
          >
            {t("open")}
          </Button>
          {!canOpen && (
            <Text size="sm" c="dimmed">
              {t("needsPublished")}
            </Text>
          )}
        </Group>
        <DataTable
          caption={t("caption")}
          columns={columns}
          rows={changes.data ?? []}
          getRowKey={(row) => row.id}
          loading={changes.data === undefined && changes.error === undefined}
          error={
            changes.error === undefined
              ? undefined
              : errorMessage(changes.error)
          }
          onRetry={changes.reload}
          minWidth={640}
          empty={
            <EmptyState
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              tone="global"
            />
          }
        />
      </FormSection>

      {selected && (
        <FormSection id="changes-detail" title={t("detailTitle")}>
          <Stack gap="lg">
            <Card withBorder padding="sm" radius="sm">
              <Stack gap="xs">
                <Group gap="xs" wrap="wrap">
                  <Text size="sm" fw={600}>
                    {selected.title || t("untitled")}
                  </Text>
                  <ChangeStateBadge state={selected.state} />
                  {bump && (
                    <Badge variant="light" color={BUMP_COLORS[bump]}>
                      {t("bump.label", { value: t(`bump.${bump}`) })}
                    </Badge>
                  )}
                </Group>
                <Text size="sm">
                  {selected.description || t("noDescription")}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("detailMeta", {
                    name: selected.authorName,
                    version: selected.baseVersion,
                    value: selected.revision,
                  })}
                </Text>
                {selected.review && (
                  <Stack gap={2}>
                    <Group gap="xs" wrap="wrap">
                      <Badge
                        variant="light"
                        color={
                          selected.review.state === "approved"
                            ? "green"
                            : selected.review.state === "rejected"
                              ? "red"
                              : "blue"
                        }
                      >
                        {t(`reviewStates.${selected.review.state}`)}
                      </Badge>
                      {selected.review.revision !== undefined && (
                        <Text size="xs" c="dimmed">
                          {t("reviewRevision", {
                            value: selected.review.revision,
                          })}
                        </Text>
                      )}
                    </Group>
                    {selected.review.submitterName && (
                      <Text size="xs" c="dimmed">
                        {t("submittedBy", {
                          name: selected.review.submitterName,
                        })}
                      </Text>
                    )}
                    {selected.review.note && (
                      <Text size="sm">
                        {t("reviewNote", { value: selected.review.note })}
                      </Text>
                    )}
                    {selected.review.reviewerName && (
                      <Text size="xs" c="dimmed">
                        {t("reviewedBy", {
                          name: selected.review.reviewerName,
                        })}
                      </Text>
                    )}
                    {selected.review.decisionNote && (
                      <Text size="sm">
                        {t("decisionNote", {
                          value: selected.review.decisionNote,
                        })}
                      </Text>
                    )}
                  </Stack>
                )}
                {stale && (
                  <Alert color="yellow" role="status">
                    <Text size="sm">{t("changedSinceReview")}</Text>
                  </Alert>
                )}
                {outdated && detail.publishedVersion !== null && (
                  <Alert color="yellow" role="status">
                    <Text size="sm">
                      {t("outdated", {
                        draft: selected.baseVersion,
                        published: detail.publishedVersion,
                      })}
                    </Text>
                  </Alert>
                )}
                {conflicts.length > 0 && (
                  <Alert
                    color="red"
                    title={t("conflictsTitle")}
                    icon={<IconAlertTriangle size={18} aria-hidden />}
                    role="alert"
                  >
                    <List size="sm" spacing={2}>
                      {conflicts.map((conflict, index) => (
                        <List.Item key={`${conflict.path.join(".")}:${index}`}>
                          {fieldLabel(conflict.path.map(String).join("."))}:{" "}
                          {conflict.message}
                        </List.Item>
                      ))}
                    </List>
                  </Alert>
                )}
                <Group gap="sm" wrap="wrap">
                  {selected && canEditChange(user, selected) && (
                    <Button
                      type="button"
                      variant="default"
                      size="xs"
                      onClick={() => {
                        setEditTarget(selected);
                        setFormIssues({});
                        setActionError(undefined);
                      }}
                    >
                      {t("edit.action")}
                    </Button>
                  )}
                  {selected &&
                    canRebaseChange(user, selected, maintainers) &&
                    (outdated || conflicts.length > 0) && (
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        loading={rebaseAction.pending}
                        disabled={rebaseAction.pending}
                        onClick={() => void handleRebase()}
                      >
                        {t("rebase")}
                      </Button>
                    )}
                </Group>
              </Stack>
            </Card>

            <Stack gap="sm">
              <Text size="sm" fw={600}>
                {t("diffTitle")}
              </Text>
              {base.data === undefined && base.error !== undefined ? (
                <LoadState
                  error={errorMessage(base.error)}
                  onRetry={base.reload}
                />
              ) : base.data === undefined ? (
                <LoadState />
              ) : (
                <DataTable
                  caption={t("diffCaption", {
                    draft: selected.baseVersion,
                  })}
                  columns={[
                    {
                      key: "field",
                      header: t("diff.columns.field"),
                      render: (row) => (
                        <Text size="sm">{fieldLabel(row.path)}</Text>
                      ),
                    },
                    {
                      key: "before",
                      header: t("diff.columns.before"),
                      render: (row) => (
                        <Text
                          size="xs"
                          ff="monospace"
                          style={{ wordBreak: "break-word" }}
                        >
                          {row.before}
                        </Text>
                      ),
                    },
                    {
                      key: "after",
                      header: t("diff.columns.after"),
                      render: (row) => (
                        <Text
                          size="xs"
                          ff="monospace"
                          style={{ wordBreak: "break-word" }}
                        >
                          {row.after}
                        </Text>
                      ),
                    },
                  ]}
                  rows={diff}
                  getRowKey={(row) => row.path}
                  minWidth={640}
                  empty={
                    <Text size="sm" c="dimmed">
                      {t("diff.empty")}
                    </Text>
                  }
                />
              )}
            </Stack>

            <Stack gap="sm">
              <Text size="sm" fw={600}>
                {t("checks.title")}
              </Text>
              {checkError && (
                <Alert color="red" role="alert">
                  <Text size="sm">{checkError}</Text>
                </Alert>
              )}
              <CheckList
                checks={selectedChecks}
                canConfirm={canMaintain}
                onRun={() => void handleRunChecks()}
                running={checksAction.pending}
                onConfirm={() => void handleConfirmChecks()}
                confirming={confirmAction.pending}
              />
              {selectedChecks.length === 0 && (
                <Text size="sm" c="dimmed">
                  {t("checks.none")}
                </Text>
              )}
            </Stack>

            {formIssues.state && (
              <Alert color="red" role="alert">
                <Text size="sm">{formIssues.state}</Text>
              </Alert>
            )}
            {actionError && (
              <Alert color="red" role="alert">
                <Text size="sm">{actionError}</Text>
              </Alert>
            )}

            {canSubmit && (
              <Card withBorder padding="sm" radius="sm">
                <Stack gap="sm">
                  <Text size="sm" fw={600}>
                    {t("submitTitle")}
                  </Text>
                  <Textarea
                    label={t("note")}
                    value={submitNote}
                    onChange={(event) =>
                      setSubmitNote(event.currentTarget.value)
                    }
                    error={formIssues.note}
                    maxLength={500}
                    minRows={2}
                    disabled={submitAction.pending}
                  />
                  <Group gap="sm">
                    <Button
                      type="button"
                      loading={submitAction.pending}
                      disabled={submitAction.pending}
                      onClick={() => void handleSubmitChange()}
                    >
                      {t("submit")}
                    </Button>
                  </Group>
                </Stack>
              </Card>
            )}

            {selectedState === "submitted" && canDecideHere && (
              <Card withBorder padding="sm" radius="sm">
                <Stack gap="sm">
                  <Text size="sm" fw={600}>
                    {t("decisionTitle")}
                  </Text>
                  <Textarea
                    label={t("note")}
                    value={decisionNote}
                    onChange={(event) =>
                      setDecisionNote(event.currentTarget.value)
                    }
                    error={formIssues.note}
                    maxLength={500}
                    minRows={2}
                    disabled={approveAction.pending || rejectAction.pending}
                  />
                  <Group gap="sm">
                    <Button
                      type="button"
                      color="green"
                      loading={approveAction.pending}
                      disabled={approveAction.pending || rejectAction.pending}
                      onClick={() => void handleDecision("approve")}
                    >
                      {t("approve")}
                    </Button>
                    <Button
                      type="button"
                      color="red"
                      variant="default"
                      loading={rejectAction.pending}
                      disabled={approveAction.pending || rejectAction.pending}
                      onClick={() => void handleDecision("reject")}
                    >
                      {t("reject")}
                    </Button>
                  </Group>
                </Stack>
              </Card>
            )}
          </Stack>
        </FormSection>
      )}

      <Modal
        opened={openOpened}
        onClose={() => setOpenOpened(false)}
        title={t("openForm.title")}
        centered
      >
        {openOpened && detail.publishedVersion !== null && (
          <OpenChangeForm
            toolboxID={id}
            versions={versions.data ?? []}
            defaultBase={detail.publishedVersion}
            onCancel={() => setOpenOpened(false)}
            onOpened={(created) => {
              setOpenOpened(false);
              selectChange(created.id);
              refreshAfterChange();
            }}
          />
        )}
      </Modal>

      <Modal
        opened={editTarget !== undefined}
        onClose={() => setEditTarget(undefined)}
        title={t("edit.title")}
        centered
        size="lg"
      >
        {editTarget && (
          <EditChangeForm
            toolboxID={id}
            change={editTarget}
            onCancel={() => setEditTarget(undefined)}
            onSaved={() => {
              setEditTarget(undefined);
              refreshAfterChange();
            }}
          />
        )}
      </Modal>
    </Stack>
  );
}
