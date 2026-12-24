"use client";

import {
  Alert,
  Modal,
  Stack,
  Text,
  TextInput,
  Button,
  Group,
} from "@mantine/core";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";

import { ReleaseDiff } from "@/app/_components/release/diff";
import {
  ReleaseTimeline,
  type TimelineEntry,
} from "@/app/_components/release/timeline";
import { errorMessage, isConflict } from "@/app/_lib/errors";
import type { Maintainer } from "@/app/_lib/maintainers";
import { useAction, useResource } from "@/app/_lib/use-request";
import { useUserNames } from "@/app/_lib/use-user-names";
import {
  fetchAgentDiff,
  fetchAgentVersions,
  formatHistoryDate,
  promoteAgent,
  promoteInput,
} from "../_lib/history";
import { downloadManifest } from "../_lib/manifest";
import { manifestApi } from "../_lib/manifest-api";

/**
 * How an agent is released: its versions and labels on the shared timeline. Rolling back moves a label, and publishing
 * is the header's action.
 */
export function AgentRelease({
  agentID,
  name,
  labels,
  draftAhead,
  dirty = false,
  readOnly = false,
  onMoved,
  onPublishAgain,
  admin = false,
  maintainers,
}: {
  agentID: string;
  name?: string;
  labels: Record<string, number>;
  /** The saved draft differs from the newest version. */
  draftAhead: boolean;
  dirty?: boolean;
  readOnly?: boolean;
  onMoved: () => Promise<void>;
  onPublishAgain: () => void;
  admin?: boolean;
  maintainers?: readonly Maintainer[];
}) {
  const t = useTranslations("Agents.versions");
  const tRelease = useTranslations("Release");
  const tComponents = useTranslations("Components");
  const tManifest = useTranslations("Agents.manifest");
  const locale = useLocale();
  const nameOf = useUserNames(admin, maintainers);
  const load = useCallback(() => fetchAgentVersions(agentID), [agentID]);
  const versions = useResource(`agent:${agentID}:versions`, load);
  const rows = versions.data ?? [];
  const move = useAction();
  const [failure, setFailure] = useState<{ title?: string; message: string }>();
  const [notice, setNotice] = useState<string>();
  const [pointing, setPointing] = useState<number>();
  const loadDiff = useCallback(
    async (from: number, to: number) => ({
      rows: (await fetchAgentDiff(agentID, from, to)).fields,
    }),
    [agentID],
  );

  async function point(label: string, version: number, reason: string) {
    setFailure(undefined);
    setNotice(undefined);
    const found = promoteInput(label, version, reason, labels[label] ?? null);
    if ("issues" in found) {
      setFailure({ message: Object.values(found.issues).join(" ") });
      return false;
    }
    const done = await move.runDetailed(() =>
      promoteAgent(agentID, found.label, found.input),
    );
    if ("failure" in done) {
      // Someone else moved it first: read where it points now.
      if (isConflict(done.failure)) await onMoved();
      setFailure({ message: errorMessage(done.failure) });
      return false;
    }
    setNotice(
      t("labels.moved", {
        name: done.value.label,
        version: done.value.version,
      }),
    );
    versions.reload();
    await onMoved();
    return true;
  }

  async function exportVersion(version: number) {
    setFailure(undefined);
    try {
      const exported = await manifestApi.export(
        agentID,
        version,
        `${name ?? agentID}.yaml`,
      );
      downloadManifest(exported.blob, exported.filename);
    } catch (cause) {
      setFailure({
        title: tManifest("exportFailed"),
        message: errorMessage(cause),
      });
    }
  }

  const entries: TimelineEntry[] = rows.toReversed().map((entry) => {
    const here = Object.keys(labels)
      .filter((label) => labels[label] === entry.version)
      .toSorted();
    // A label rolls back to the version published just before the one it points at.
    const returning = Object.entries(labels)
      .filter(
        ([, version]) =>
          rows.filter((row) => row.version < version).at(-1)?.version ===
          entry.version,
      )
      .map(([label]) => label)
      .toSorted();
    return {
      key: String(entry.version),
      title: tRelease("versionLabel", { version: entry.version }),
      live: labels.production === entry.version,
      labels: here,
      note: entry.changelog ?? undefined,
      meta: (
        <>
          {nameOf(entry.author)} ·{" "}
          <time dateTime={entry.createdAt}>
            {formatHistoryDate(entry.createdAt, locale)}
          </time>
        </>
      ),
      details: (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {tRelease("hash")}: {entry.hash}
        </Text>
      ),
      actions: [
        ...(readOnly
          ? []
          : [
              ...returning.map((label) => ({
                key: `rollback:${label}`,
                label: t("labels.rollbackLabel", {
                  name: label,
                  version: entry.version,
                }),
                disabled: move.pending,
                onClick: () =>
                  void point(
                    label,
                    entry.version,
                    t("labels.rollbackReason", { version: entry.version }),
                  ),
              })),
              {
                key: "point",
                label: t("labels.pointAt", { version: entry.version }),
                disabled: move.pending,
                onClick: () => {
                  setFailure(undefined);
                  setPointing(entry.version);
                },
              },
            ]),
        {
          key: "export",
          label: t("exportVersion", { version: entry.version }),
          onClick: () => void exportVersion(entry.version),
        },
      ],
    };
  });

  return (
    <Stack gap="lg">
      {failure && pointing === undefined && (
        <Alert color="red" title={failure.title} role="alert">
          <Text size="sm">{failure.message}</Text>
        </Alert>
      )}
      {notice && (
        <Text size="sm" c="green" role="status">
          {notice}
        </Text>
      )}
      <ReleaseTimeline
        draft={{
          summary: t(
            dirty ? "draft.unsaved" : draftAhead ? "draft.ahead" : "draft.same",
          ),
          // Parts that follow a label are frozen at publish, so an unchanged draft may still be worth publishing.
          actions:
            readOnly || dirty || draftAhead
              ? []
              : [
                  {
                    key: "again",
                    label: t("draft.publishAgain"),
                    onClick: onPublishAgain,
                  },
                ],
        }}
        entries={entries}
        loading={versions.data === undefined && versions.error === undefined}
        error={
          versions.error === undefined
            ? undefined
            : errorMessage(versions.error)
        }
        onRetry={versions.reload}
        empty={t("empty")}
      />
      <ReleaseDiff
        cacheKey={`agent:${agentID}:diff`}
        versions={rows.map((entry) => entry.version)}
        load={loadDiff}
      />
      <Modal
        closeButtonProps={{ "aria-label": tComponents("close") }}
        opened={pointing !== undefined}
        onClose={() => setPointing(undefined)}
        title={t("labels.pointAt", { version: pointing ?? 0 })}
        centered
      >
        {pointing !== undefined && (
          <PointForm
            pending={move.pending}
            error={failure?.message}
            onCancel={() => setPointing(undefined)}
            onSubmit={async (label, reason) => {
              if (await point(label, pointing, reason)) setPointing(undefined);
            }}
          />
        )}
      </Modal>
    </Stack>
  );
}

function PointForm({
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  error?: string;
  onSubmit: (label: string, reason: string) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("Agents.versions.labels");
  const tCommon = useTranslations("Common");
  const [label, setLabel] = useState("production");
  const [reason, setReason] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    void onSubmit(label, reason);
  }
  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("description")}
        </Text>
        <TextInput
          label={t("label")}
          placeholder={t("labelPlaceholder")}
          value={label}
          onChange={(event) => setLabel(event.currentTarget.value)}
          disabled={pending}
        />
        <TextInput
          label={t("reason")}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          maxLength={500}
          disabled={pending}
        />
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button type="button" variant="default" onClick={onCancel}>
            {tCommon("cancel")}
          </Button>
          <Button type="submit" loading={pending}>
            {t("promote")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
