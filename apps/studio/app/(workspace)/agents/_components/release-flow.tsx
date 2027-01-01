"use client";

import { Alert, Stack, Text, Textarea } from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { client } from "@/app/_lib/client";
import { errorMessage, isConflict } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { isBuilder } from "@/app/_lib/workspace-scope";
import {
  fetchAgentDraft,
  fetchAgentVersions,
  hasUnpublishedChanges,
  promoteAgent,
  promoteInput,
  publishAgent,
  publishInput,
} from "../_lib/history";
import { releaseState } from "../_lib/workbench";

const loadSettings = async () => client.settings.get();

/** Versions, release state and the publish and make-live steps of a saved agent. */
export function useReleaseFlow({
  id,
  versioned,
  release,
  applyRelease,
  onReload,
}: {
  id?: string;
  versioned: boolean;
  release: {
    revision?: number;
    hash?: string;
    labels?: Record<string, number>;
  };
  applyRelease: (record: AgentSpec.Draft) => void;
  onReload?: () => void;
}) {
  const [dialog, setDialog] = useState<"publish" | "makeLive">();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState("");
  const action = useAction();
  const hasRelease = release.hash !== undefined;
  const loadVersions = useCallback(
    () =>
      id && hasRelease
        ? fetchAgentVersions(id)
        : Promise.resolve<AgentSpec.VersionSummary[] | undefined>(undefined),
    [id, hasRelease],
  );
  const versions = useResource(
    id && hasRelease
      ? `agent:${id}:versions`
      : `agent:pending:${id ?? "new"}:versions`,
    loadVersions,
  );
  const loadPolicy = useCallback(
    async () =>
      id && versioned ? client.agent.releasePolicy(id) : Promise.resolve(null),
    [id, versioned],
  );
  const policy = useResource(`agent:${id ?? "new"}:release-policy`, loadPolicy);
  const settings = useResource("settings.info", loadSettings);

  const nextVersion = (versions.data?.at(-1)?.version ?? 0) + 1;
  const state = releaseState({
    labels: release.labels,
    draftAhead: hasUnpublishedChanges(
      release.hash,
      versions.data,
      release.labels,
    ),
    guarded: Boolean(policy.data?.policy?.labels.includes("production")),
  });
  // Unknown settings read as off: the button then promises less than it may do.
  const user = useOptionalAuth()?.user;
  // A builder's publish is a submission: someone else approves it before it serves anyone.
  const submits = user !== undefined && isBuilder(user);
  const awaitingApproval = Boolean(
    versions.data?.find((entry) => entry.version === state.latest)
      ?.awaitingApproval,
  );
  const publishGoesLive =
    !submits &&
    settings.data?.registry.autoPromote !== false &&
    settings.data !== undefined &&
    !state.guarded;

  const open = (next: "publish" | "makeLive") => {
    setError(undefined);
    setDialog(next);
  };

  async function refresh() {
    versions.reload();
    const fresh = await fetchAgentDraft(id!).catch(() => undefined);
    if (fresh) applyRelease(fresh);
    invalidate(`agent:${id}`);
    onReload?.();
  }

  async function publish(): Promise<boolean> {
    if (!id) return false;
    setError(undefined);
    const found = publishInput(note, release.revision);
    if ("issues" in found) {
      setError(Object.values(found.issues).join(" "));
      return false;
    }
    const done = await action.runDetailed(() => publishAgent(id, found.input));
    if ("failure" in done) {
      setError(errorMessage(done.failure));
      return false;
    }
    setNote("");
    await refresh();
    return true;
  }

  async function makeLive(): Promise<boolean> {
    const version = release.labels?.latest;
    if (!id || version === undefined) return false;
    setError(undefined);
    const found = promoteInput(
      "production",
      version,
      "",
      release.labels?.production ?? null,
    );
    if ("issues" in found) {
      setError(Object.values(found.issues).join(" "));
      return false;
    }
    const done = await action.runDetailed(() =>
      promoteAgent(id, found.label, found.input),
    );
    if ("failure" in done) {
      setError(errorMessage(done.failure));
      if (isConflict(done.failure)) await refresh();
      return false;
    }
    await refresh();
    return true;
  }

  return {
    versions: versions.data,
    state,
    nextVersion,
    publishGoesLive,
    submits,
    awaitingApproval,
    pending: action.pending,
    refresh,
    openPublish: () => open("publish"),
    openMakeLive: () => open("makeLive"),
    dialog,
    close: () => setDialog(undefined),
    error,
    note,
    setNote,
    publish,
    makeLive,
  };
}

/** Confirmations for publishing and making a version live. */
export function ReleaseDialogs({
  flow,
}: {
  flow: ReturnType<typeof useReleaseFlow>;
}) {
  const t = useTranslations("Agents");
  const { state, nextVersion, publishGoesLive } = flow;
  const failure = flow.error && (
    <Alert color="red" role="alert">
      {flow.error}
    </Alert>
  );
  const publishLabel = flow.submits
    ? t("workbench.submit", { version: nextVersion })
    : publishGoesLive
      ? t("workbench.publishLive")
      : t("workbench.publish", { version: nextVersion });
  const makeLiveLabel = t("workbench.makeLive", { version: state.latest ?? 0 });
  return (
    <>
      <ConfirmModal
        opened={flow.dialog === "publish"}
        onClose={flow.close}
        onConfirm={flow.publish}
        title={
          flow.submits
            ? t("workbench.submit", { version: nextVersion })
            : t("workbench.publishTitle", { version: nextVersion })
        }
        confirmLabel={publishLabel}
        color="brand"
        pending={flow.pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {flow.submits
              ? t("workbench.effect.submit")
              : publishGoesLive
                ? t("workbench.effect.publishLive")
                : state.guarded
                  ? t("workbench.effect.publishGuarded")
                  : t("workbench.effect.publish")}
          </Text>
          <Textarea
            label={t("changelog.label")}
            value={flow.note}
            onChange={(event) => flow.setNote(event.currentTarget.value)}
            maxLength={500}
            autosize
            minRows={2}
          />
          {failure}
        </Stack>
      </ConfirmModal>
      <ConfirmModal
        opened={flow.dialog === "makeLive"}
        onClose={flow.close}
        onConfirm={flow.makeLive}
        title={makeLiveLabel}
        confirmLabel={makeLiveLabel}
        color="brand"
        pending={flow.pending}
      >
        <Stack gap="sm">
          <Text size="sm">{t("workbench.effect.makeLive")}</Text>
          {failure}
        </Stack>
      </ConfirmModal>
    </>
  );
}
