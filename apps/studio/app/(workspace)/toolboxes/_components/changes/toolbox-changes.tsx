"use client";

import {
  Alert,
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
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import {
  ChangeRequests,
  type ChangeAdapter,
} from "@/app/_components/release/changes";
import { DiffTable } from "@/app/_components/release/diff";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { fieldLabel, type Issues } from "@/app/_lib/issues";
import { withQuery, writeParam } from "@/app/_lib/list-search";
import type { RoleUser } from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { mayBuild } from "@/app/_lib/workspace-scope";
import {
  canDecideChange,
  canEditChange,
  canRebaseChange,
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
import { ProcessDiagrams } from "../process/process-diagrams";

const BUMP_COLORS: Record<Bump, string> = {
  major: "red",
  minor: "blue",
  patch: "green",
  none: "gray",
};

/** A value the contract refuses is reported like any other failed write. */
function accepted<T>(found: { input: T } | { issues: Issues }): T {
  if ("issues" in found) throw new Error(Object.values(found.issues).join(" "));
  return found.input;
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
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

/** What a toolbox change would do: the version it implies, what differs from its base, and whether it passes. */
function ChangeEvidence({
  toolboxID: id,
  change: selected,
  canMaintain,
  canRun = true,
  checksByKey,
  setChecksByKey,
}: {
  toolboxID: string;
  change: Toolbox.ChangeRequest;
  canMaintain: boolean;
  canRun?: boolean;
  /** Kept by the caller, so results survive looking at another change. */
  checksByKey: Record<string, Toolbox.Check[]>;
  setChecksByKey: (
    update: (
      current: Record<string, Toolbox.Check[]>,
    ) => Record<string, Toolbox.Check[]>,
  ) => void;
}) {
  const t = useTranslations("Toolboxes.changes");
  const loadBase = useCallback(
    () => client.toolbox.version(id, selected.baseVersion),
    [id, selected.baseVersion],
  );
  const base = useResource(
    `toolbox:${id}:version:${selected.baseVersion}`,
    loadBase,
  );
  const [checkError, setCheckError] = useState<string>();
  const checksAction = useAction();
  const confirmAction = useAction();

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

  const bump = base.data && classifyBump(base.data.spec, selected.spec);
  const selectedChecks =
    checksByKey[`${selected.id}:${selected.revision}`] ?? [];

  return (
    <Stack gap="lg">
      <Stack gap="sm">
        <Group gap="xs">
          <Text size="sm" fw={600}>
            {t("diffTitle")}
          </Text>
          {bump && (
            <Badge variant="light" color={BUMP_COLORS[bump]}>
              {t("bump.label", { value: t(`bump.${bump}`) })}
            </Badge>
          )}
        </Group>
        {base.data === undefined ? (
          <LoadState
            error={
              base.error === undefined ? undefined : errorMessage(base.error)
            }
            onRetry={base.reload}
          />
        ) : (
          <DiffTable
            caption={t("diffCaption", { draft: selected.baseVersion })}
            rows={diffSpecs(base.data.spec, selected.spec).map((row) => ({
              ...row,
              path: fieldLabel(row.path),
            }))}
            before={t("diff.columns.before")}
            after={t("diff.columns.after")}
          />
        )}
      </Stack>
      <ProcessDiagrams composites={selected.spec.composites} />
      {canRun && (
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
      )}
    </Stack>
  );
}

/** Change requests against a toolbox's published versions, on the shared view. The chosen one is kept in the URL. */
export function ToolboxChanges({
  detail,
  user,
  onDetailChange,
}: {
  detail: Toolbox.Detail;
  user: RoleUser;
  onDetailChange: (detail: Toolbox.Detail) => void;
}) {
  const t = useTranslations("Toolboxes.changes");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const id = detail.id;
  const maintainers =
    detail.maintainers && detail.maintainers.length > 0
      ? detail.maintainers.map((entry) => entry.id)
      : detail.ownerID === null
        ? []
        : [detail.ownerID];
  const loadVersions = useCallback(() => client.toolbox.versions(id), [id]);
  const versions = useResource(`toolbox:${id}:versions`, loadVersions);
  const [checksByKey, setChecksByKey] = useState<
    Record<string, Toolbox.Check[]>
  >({});
  const published = (versions.data ?? [])
    .filter((entry) => entry.status === "published")
    .map((entry) => entry.version);
  const outdated = (change: Toolbox.ChangeRequest) =>
    detail.publishedVersion !== null &&
    change.baseVersion !== detail.publishedVersion;

  /** Anything that moves a change also moves the review queue and the toolbox list. */
  async function write<T>(task: Promise<T>): Promise<T> {
    const result = await task.finally(() => {
      invalidate(`toolbox:${id}:changes`);
      invalidate("review.queue");
      invalidate("toolbox.list");
    });
    return result;
  }

  const adapter: ChangeAdapter<Toolbox.ChangeRequest> = {
    cacheKey: `toolbox:${id}:changes`,
    list: () => client.toolbox.changes(id),
    open: async (input) =>
      write(
        client.toolbox.openChange(
          id,
          accepted(
            openChangeInput(
              input.baseVersion,
              input.title ?? "",
              input.description ?? "",
            ),
          ),
        ),
      ),
    update: async (change, input) =>
      write(
        client.toolbox.updateChange(
          id,
          change.id,
          accepted(
            updateChangeInput(
              input.spec,
              input.expectedRevision,
              input.title ?? "",
              change.spec.description,
            ),
          ),
        ),
      ),
    submit: async (change, note) =>
      write(
        client.toolbox.submitChange(
          id,
          change.id,
          accepted(submitChangeInput(note, change.revision)),
        ),
      ),
    approve: async (change, note) => {
      await write(
        client.toolbox.approveChange(
          id,
          change.id,
          accepted(decideChangeInput(note, change.revision)),
        ),
      );
      // Approval publishes: the editor has to read the toolbox again.
      invalidate(`toolbox:${id}`);
      await client.toolbox.get(id).then(onDetailChange, () => undefined);
    },
    reject: async (change, note) =>
      write(
        client.toolbox.rejectChange(
          id,
          change.id,
          accepted(decideChangeInput(note, change.revision)),
        ),
      ),
    rebase: async (change) =>
      write(
        client.toolbox.rebaseChange(
          id,
          change.id,
          accepted(rebaseChangeInput(change.revision)),
        ),
      ),
    readOnly: !mayBuild(user),
    can: {
      edit: (change) => canEditChange(user, change),
      submit: (change) =>
        mayBuild(user) &&
        change.authorID === user.id &&
        (change.state === "open" ||
          change.state === "rejected" ||
          (change.state === "submitted" && reviewStale(change))),
      rebase: (change) =>
        canRebaseChange(user, change, maintainers) &&
        (outdated(change) || (change.conflicts ?? []).length > 0),
      decide: (change) => canDecideChange(user, change, maintainers),
    },
    base: {
      initial: detail.publishedVersion ?? 1,
      options:
        published.length > 0
          ? published
          : detail.publishedVersion === null
            ? []
            : [detail.publishedVersion],
      unavailable:
        detail.publishedVersion === null ? t("needsPublished") : undefined,
    },
    editsDescription: false,
    notice: (change) =>
      outdated(change) && (
        <Alert color="yellow" role="status">
          <Text size="sm">
            {t("outdated", {
              draft: change.baseVersion,
              published: detail.publishedVersion!,
            })}
          </Text>
        </Alert>
      ),
    extra: (change) => (
      <ChangeEvidence
        key={change.id}
        toolboxID={id}
        change={change}
        canMaintain={canMaintainToolbox(user, detail)}
        canRun={mayBuild(user)}
        checksByKey={checksByKey}
        setChecksByKey={setChecksByKey}
      />
    ),
  };

  return (
    <ChangeRequests
      adapter={adapter}
      selectedID={searchParams.get("change") ?? undefined}
      onSelect={(changeID) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set("tab", "changes");
        router.replace(
          withQuery(pathname, writeParam(params, "change", changeID)),
          { scroll: false },
        );
      }}
    />
  );
}
