"use client";

import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode, type RefObject } from "react";

import { AreaTabs } from "./area-tabs";
import { focusFirstInvalid } from "./field-issue-summary";
import { LoadState } from "./load-state";
import { PageContainer } from "./page-container";
import { SaveStatus, type SaveState } from "./save-status";
import { UnsavedGuard } from "./unsaved-guard";
import type { AREAS, AreaKey } from "../_lib/areas";
import { client } from "../_lib/client";
import { mapError, type MappedError } from "../_lib/errors";
import type { Issues } from "../_lib/issues";
import { invalidate, useAction, useResource } from "../_lib/use-request";

const loadSettings = () => client.settings.get();

export type SettingsSave = {
  issues: Issues;
  error?: MappedError;
  saveState: SaveState;
  pending: boolean;
  /** Call on every edit. */
  touched: () => void;
  /** Shows what validation found and focuses the first invalid field. */
  invalid: (issues: Issues) => void;
  /** Runs the save and reports whether the server took it. */
  save: (task: () => Promise<unknown>) => Promise<boolean>;
};

function useSettingsSave() {
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const [saveState, setSaveState] = useState<SaveState>("clean");
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  function invalid(found: Issues) {
    setIssues(found);
    if (formRef.current) focusFirstInvalid(found, formRef.current);
  }

  async function save(task: () => Promise<unknown>) {
    setError(undefined);
    setIssues({});
    setSaveState("saving");
    const result = await runDetailed(task);
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      invalid(mapped.issues);
      setError(mapped);
      setSaveState("error");
      return false;
    }
    invalidate("settings.info");
    setSaveState("saved");
    return true;
  }

  const form: SettingsSave = {
    issues,
    error,
    saveState,
    pending,
    touched: () => setSaveState("dirty"),
    invalid,
    save,
  };
  // The ref stays outside `form`, which is read while rendering.
  return { form, formRef };
}

/**
 * A tab that edits part of the platform settings. Every tab saves the whole record at the revision it read, with only
 * its own part changed, so the server still refuses a stale write.
 */
export function PlatformSettingsPage({
  area,
  active,
  intro,
  children,
}: {
  area: Exclude<AreaKey, "account">;
  active: (typeof AREAS)[AreaKey][number]["href"];
  intro?: string;
  children: (context: {
    settings: Settings.Detail;
    reload: () => void;
    form: SettingsSave;
    formRef: RefObject<HTMLFormElement | null>;
  }) => ReactNode;
}) {
  const t = useTranslations("Shell.areas");
  const resource = useResource<Settings.Detail>("settings.info", loadSettings);
  const { form, formRef } = useSettingsSave();
  const dirty = form.saveState === "dirty" || form.saveState === "error";

  return (
    <PageContainer variant="form">
      <UnsavedGuard dirty={dirty} />
      <Stack gap="lg">
        <PageHeader title={t(area)} />
        <AreaTabs area={area} active={active} dirty={dirty} />
        {intro && <Text c="dimmed">{intro}</Text>}
        {resource.data === undefined ? (
          <LoadState
            error={
              resource.error === undefined
                ? undefined
                : mapError(resource.error).message
            }
            onRetry={resource.reload}
          />
        ) : (
          children({
            settings: resource.data,
            reload: resource.reload,
            form,
            formRef,
          })
        )}
      </Stack>
    </PageContainer>
  );
}

export function SettingsFailure({
  error,
  onReload,
}: {
  error?: MappedError;
  onReload: () => void;
}) {
  const t = useTranslations("Settings");
  if (!error) return null;
  return (
    <Alert color="red" title={t("failed")} role="alert">
      <Stack gap="sm">
        <Text size="sm">{error.message}</Text>
        <Button
          type="button"
          variant="default"
          size="xs"
          w="fit-content"
          onClick={onReload}
        >
          {t("reload")}
        </Button>
      </Stack>
    </Alert>
  );
}

export function SettingsSubmit({ form }: { form: SettingsSave }) {
  const t = useTranslations("Settings");
  return (
    <Group gap="sm">
      <Button type="submit" loading={form.pending}>
        {t("save")}
      </Button>
      <SaveStatus state={form.saveState} error={form.error?.message} />
    </Group>
  );
}
