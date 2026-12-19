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
  TextInput,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useCallback, useMemo, useState, type FormEvent } from "react";

import { FieldIssueSummary } from "@/app/_components/field-issue-summary";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { useAction, useResource } from "@/app/_lib/use-request";
import { forkDefaults, forkInput } from "../_lib/settings";

function ForkForm({
  detail,
  onForked,
  onClose,
}: {
  detail: Toolbox.Detail;
  onForked: (forked: Toolbox.Detail) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Toolboxes.fork");
  const defaults = useMemo(() => forkDefaults(detail.spec), [detail.spec]);
  const [name, setName] = useState(defaults.name);
  const [prefix, setPrefix] = useState(defaults.prefix);
  const [description, setDescription] = useState(detail.spec.description);
  const [version, setVersion] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();
  const action = useAction();

  const id = detail.id;
  const loadVersions = useCallback(() => client.toolbox.versions(id), [id]);
  const versions = useResource(`toolbox:${id}:versions`, loadVersions);
  const versionOptions = useMemo(
    () =>
      (versions.data ?? []).map((entry) => ({
        value: String(entry.version),
        label:
          entry.status === "published"
            ? t("versionPublished", { version: entry.version })
            : t("versionDraft", { version: entry.version }),
      })),
    [t, versions.data],
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.pending) return;
    const found = forkInput({
      name,
      prefix,
      description,
      ...(version === null ? {} : { version: Number(version) }),
    });
    if ("issues" in found) {
      setIssues(found.issues);
      setFailure(undefined);
      return;
    }
    setIssues({});
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      client.toolbox.fork(detail.id, found.input),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setIssues(mapped.issues);
      setFailure(mapped.message);
      return;
    }
    onForked(done.value);
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("description")}
        </Text>
        <FieldIssueSummary issues={issues} />
        <TextInput
          label={t("name")}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          error={issues.name}
          required
          autoComplete="off"
          disabled={action.pending}
        />
        <TextInput
          label={t("prefix")}
          description={t("prefixHint")}
          value={prefix}
          onChange={(event) => setPrefix(event.currentTarget.value)}
          error={issues.prefix}
          required
          autoComplete="off"
          disabled={action.pending}
        />
        <Textarea
          label={t("toolboxDescription")}
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
          error={issues.description}
          minRows={2}
          disabled={action.pending}
        />
        <Select
          label={t("version")}
          placeholder={t("versionDefault")}
          data={versionOptions}
          value={version}
          onChange={setVersion}
          error={issues.version}
          clearable
          disabled={action.pending || versions.loading}
          comboboxProps={{ withinPortal: true }}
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
            onClick={onClose}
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

/** Fork a visible toolbox version into a new private draft toolbox. */
export function ForkModal({
  opened,
  detail,
  onClose,
  onForked,
}: {
  opened: boolean;
  detail: Toolbox.Detail;
  onClose: () => void;
  onForked: (forked: Toolbox.Detail) => void;
}) {
  const t = useTranslations("Toolboxes.fork");
  const tComponents = useTranslations("Components");
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("title")}
      centered
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      {opened && (
        <ForkForm detail={detail} onForked={onForked} onClose={onClose} />
      )}
    </Modal>
  );
}
