"use client";

import {
  Alert,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useTranslations } from "next-intl";
import { useReturnFocus } from "@/app/_lib/use-return-focus";
import { useCallback, useState } from "react";

import { LoadedDiff } from "@/app/_components/release/diff";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  conflictFromFailure,
  publishInput,
  submitReviewInput,
} from "../../_lib/review";
import { diff as fetchDiff } from "../../_lib/toolbox-api";
import { BUMP_RANK, bumpsAtOrAbove, bumpSemver } from "../../_lib/toolbox-diff";
import type { ExpectedVersions } from "../../_lib/toolbox-form";
import { loadToolboxDiff } from "./load-diff";

/**
 * The one place a toolbox is published or sent for approval: what changed since the published version, how far the
 * version number moves, and the note that goes with it.
 */
export function PublishDialog({
  mode,
  detail,
  expected,
  onClose,
  onDetailChange,
  onReviewChange,
  onConflict,
}: {
  mode: "publish" | "submit";
  detail: Toolbox.Detail;
  expected: ExpectedVersions;
  onClose: () => void;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  useReturnFocus(true);
  const t = useTranslations("Toolboxes.versions.review");
  const tBump = useTranslations("Toolboxes.versions.bump");
  const tComponents = useTranslations("Components");
  const tRelease = useTranslations("Release");
  const id = detail.id;
  const { publishedVersion, draftVersion } = detail;
  const publishing = mode === "publish";
  const loadBump = useCallback(async () => {
    if (!publishing || publishedVersion === null) return undefined;
    const [diff, versions] = await Promise.all([
      fetchDiff(id, publishedVersion, draftVersion),
      client.toolbox.versions(id),
    ]);
    return {
      bump: diff.bump,
      semver: versions.find((entry) => entry.version === publishedVersion)
        ?.semver,
    };
  }, [publishing, id, publishedVersion, draftVersion]);
  const release = useResource(
    `toolbox:${id}:publish-diff:${publishedVersion ?? "none"}:${draftVersion}`,
    loadBump,
  );
  const loadDiff = useCallback(
    () => loadToolboxDiff(id, publishedVersion!, draftVersion),
    [id, publishedVersion, draftVersion],
  );
  const action = useAction();
  const [note, setNote] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();
  const [raised, setRaised] = useState<Toolbox.Bump>();

  const computed = publishedVersion === null ? undefined : release.data?.bump;
  const selected =
    computed && raised && BUMP_RANK[raised] > BUMP_RANK[computed]
      ? raised
      : computed;
  const published = release.data?.semver;
  const next = (bump: Toolbox.Bump) =>
    published === undefined ? undefined : bumpSemver(published, bump);

  /** Runs one write; a conflict is the editor's to show, so the dialog gets out of its way. */
  async function send<T>(task: () => Promise<T>, done: (value: T) => void) {
    setIssues({});
    setFailure(undefined);
    const result = await action.runDetailed(task);
    if (!("failure" in result)) {
      done(result.value);
      onClose();
      return;
    }
    const conflict = conflictFromFailure(result.failure);
    if (conflict) {
      onConflict(conflict);
      onClose();
      return;
    }
    const mapped = mapError(result.failure);
    setIssues(mapped.issues);
    setFailure(mapped.message);
  }

  function confirm() {
    if (!publishing) {
      const found = submitReviewInput(note, expected);
      if ("issues" in found) return setIssues(found.issues);
      return void send(
        () => client.toolbox.submit(id, found.input),
        onReviewChange,
      );
    }
    const found = publishInput(
      note,
      expected,
      selected !== computed ? selected : undefined,
    );
    if ("issues" in found) return setIssues(found.issues);
    void send(() => client.toolbox.publish(id, found.input), onDetailChange);
  }

  return (
    <Modal
      closeButtonProps={{ "aria-label": tComponents("close") }}
      opened
      onClose={() => {
        if (!action.pending) onClose();
      }}
      title={t(publishing ? "publishTitle" : "submitTitle")}
      centered
      size="lg"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t(publishing ? "publishHint" : "submitHint")}
        </Text>
        {publishedVersion !== null && publishedVersion !== draftVersion && (
          <LoadedDiff
            cacheKey={`toolbox:${id}:diff:${publishedVersion}:${draftVersion}`}
            load={loadDiff}
            before={tRelease("versionLabel", { version: publishedVersion })}
            after={tRelease("draft")}
          />
        )}
        {publishing &&
          (publishedVersion === null ? (
            <Text size="sm">{t("firstPublish", { value: "0.1.0" })}</Text>
          ) : computed ? (
            <>
              <Text size="sm">
                {next(computed)
                  ? t("computedBumpNext", {
                      name: tBump(computed),
                      value: next(computed)!,
                    })
                  : t("computedBump", { value: tBump(computed) })}
              </Text>
              <Select
                label={t("bump")}
                description={t("bumpHint")}
                data={bumpsAtOrAbove(computed).map((bump) => ({
                  value: bump,
                  label: next(bump)
                    ? t("bumpOption", {
                        name: tBump(bump),
                        value: next(bump)!,
                      })
                    : tBump(bump),
                }))}
                value={selected ?? null}
                onChange={(value) => {
                  if (value) setRaised(Toolbox.Bump.parse(value));
                }}
                allowDeselect={false}
                clearable={false}
              />
              {selected && selected !== computed && next(selected) && (
                <Text size="xs" c="dimmed">
                  {t("raisedBump", { value: next(selected)! })}
                </Text>
              )}
            </>
          ) : release.error !== undefined ? (
            <Text size="sm" c="red">
              {t("bumpFailed")}
            </Text>
          ) : (
            <Text size="sm" c="dimmed">
              {t("bumpLoading")}
            </Text>
          ))}
        <Textarea
          label={t(publishing ? "publishNote" : "submitNote")}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
          error={issues.note}
          maxLength={500}
          autosize
          minRows={2}
        />
        {failure && (
          <Alert color="red" title={t("failed")} role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button
            type="button"
            variant="default"
            disabled={action.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
          <Button type="button" loading={action.pending} onClick={confirm}>
            {t(publishing ? "publish" : "submit")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
