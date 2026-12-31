"use client";

import { MultiSelect, Stack } from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import { useTranslations } from "next-intl";
import { useState, type FormEvent, type RefObject } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import {
  PlatformSettingsPage,
  SettingsFailure,
  SettingsSubmit,
  type SettingsSave,
} from "@/app/_components/platform-settings";
import { client } from "@/app/_lib/client";
import { useResource } from "@/app/_lib/use-request";

function GuardrailsForm({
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
  const t = useTranslations("Settings");
  const [picked, setPicked] = useState<string[]>(() => [
    ...settings.guardrails,
  ]);
  const guardrails = useResource("registry.list:guardrail", () =>
    client.registry.list({ kind: "guardrail" }),
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    void form.save(() =>
      client.settings.update({ ...settings, guardrails: picked }),
    );
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <Stack gap="xl">
        <FieldIssueSummary issues={form.issues} id="settings-issues" />
        <SettingsFailure error={form.error} onReload={onReload} />
        <FormSection
          id="platform-guardrails"
          title={t("guardrails.title")}
          description={t("guardrails.description")}
        >
          <MultiSelect
            id={fieldAnchorId("guardrails")}
            label={t("guardrails.label")}
            data={(guardrails.data ?? []).map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            value={picked}
            onChange={(value) => {
              form.touched();
              setPicked(value);
            }}
            placeholder={t("guardrails.placeholder")}
            searchable
            disabled={form.pending}
          />
        </FormSection>
        <SettingsSubmit form={form} />
      </Stack>
    </form>
  );
}

/** Guardrails applied to every run, kept in platform settings. */
export function GuardrailsPage() {
  return (
    <PlatformSettingsPage area="limits" active="/admin/ceiling/guardrails">
      {({ settings, reload, form, formRef }) => (
        <GuardrailsForm
          settings={settings}
          form={form}
          formRef={formRef}
          onReload={reload}
        />
      )}
    </PlatformSettingsPage>
  );
}
