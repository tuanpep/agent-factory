"use client";

import { Stack } from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import { useState, type FormEvent, type RefObject } from "react";

import { FieldIssueSummary } from "@/app/_components/field-issue-summary";
import {
  PlatformSettingsPage,
  SettingsFailure,
  SettingsSubmit,
  type SettingsSave,
} from "@/app/_components/platform-settings";
import { client } from "@/app/_lib/client";
import { useResource } from "@/app/_lib/use-request";
import { CompactionModelSection } from "./compaction-model-section";
import { ModelProfilesSection } from "./model-profiles-section";

function ModelProfilesForm({
  settings,
  form,
  formRef,
  onReload,
}: {
  settings: Settings.Detail;
  form: SettingsSave;
  formRef: RefObject<HTMLFormElement | null>;
  onReload: () => void;
}) {
  const [profiles, setProfiles] = useState(() => settings.modelProfiles ?? []);
  const [compactionModel, setCompactionModel] = useState(
    () => settings.compaction.model,
  );
  const providers = useResource("provider.list", () => client.provider.list());

  function submit(event: FormEvent) {
    event.preventDefault();
    void form.save(() =>
      client.settings.update({
        ...settings,
        modelProfiles: profiles,
        compaction: { ...settings.compaction, model: compactionModel },
      }),
    );
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <Stack gap="xl">
        <FieldIssueSummary issues={form.issues} id="settings-issues" />
        <SettingsFailure error={form.error} onReload={onReload} />
        <ModelProfilesSection
          profiles={profiles}
          providers={providers.data ?? []}
          issues={form.issues}
          disabled={form.pending}
          onChange={(next) => {
            form.touched();
            setProfiles(next);
          }}
        />
        <CompactionModelSection
          model={compactionModel}
          providers={providers.data ?? []}
          issues={form.issues}
          disabled={form.pending}
          onChange={(next) => {
            form.touched();
            setCompactionModel(next);
          }}
        />
        <SettingsSubmit form={form} />
      </Stack>
    </form>
  );
}

/** The models agent routing rules may select, kept in platform settings. */
export function ModelProfilesPage() {
  return (
    <PlatformSettingsPage area="models" active="/admin/providers/profiles">
      {({ settings, reload, form, formRef }) => (
        <ModelProfilesForm
          settings={settings}
          form={form}
          formRef={formRef}
          onReload={reload}
        />
      )}
    </PlatformSettingsPage>
  );
}
