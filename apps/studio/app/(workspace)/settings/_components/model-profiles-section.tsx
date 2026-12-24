"use client";

import {
  Autocomplete,
  Button,
  Group,
  Select,
  SimpleGrid,
  Text,
  TextInput,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import type { Settings } from "@xone/contracts/settings";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { issueAt, type Issues } from "@/app/_lib/issues";

type Profile = Settings.Info["modelProfiles"][number];

/** The models routing rules may select. Removing one revokes it; backup models set through the API are kept. */
export function ModelProfilesSection({
  profiles,
  providers,
  issues,
  disabled,
  onChange,
}: {
  profiles: readonly Profile[];
  providers: readonly Provider.Info[];
  issues: Issues;
  disabled?: boolean;
  onChange: (next: Profile[]) => void;
}) {
  const t = useTranslations("Settings.modelProfiles");
  const update = (index: number, patch: Partial<Profile>) =>
    onChange(
      profiles.map((profile, current) =>
        current === index ? { ...profile, ...patch } : profile,
      ),
    );

  return (
    <FormSection
      id="model-profiles"
      title={t("title")}
      description={t("description")}
      actions={
        <Button
          type="button"
          variant="default"
          leftSection={<IconPlus size={16} aria-hidden />}
          disabled={disabled || providers.length === 0}
          onClick={() =>
            onChange([
              ...profiles,
              {
                id: "",
                provider: providers[0]!.id,
                model: providers[0]!.models[0] ?? "",
                fallbacks: [],
              },
            ])
          }
        >
          {t("add")}
        </Button>
      }
    >
      {profiles.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("empty")}
        </Text>
      )}
      {profiles.map((profile, index) => {
        const prefix = `modelProfiles.${index}`;
        return (
          <Group key={index} align="flex-end" wrap="wrap" gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 3 }} style={{ flex: 1 }}>
              <TextInput
                id={fieldAnchorId(`${prefix}.id`)}
                label={t("id")}
                value={profile.id}
                onChange={(event) =>
                  update(index, { id: event.currentTarget.value })
                }
                error={issueAt(issues, `${prefix}.id`)}
                disabled={disabled}
                required
              />
              <Select
                id={fieldAnchorId(`${prefix}.provider`)}
                label={t("provider")}
                data={providers.map((provider) => ({
                  value: provider.id,
                  label: provider.name,
                }))}
                value={profile.provider}
                onChange={(value) => {
                  const provider = providers.find(
                    (entry) => entry.id === value,
                  );
                  if (provider)
                    update(index, {
                      provider: provider.id,
                      model: provider.models[0] ?? "",
                    });
                }}
                allowDeselect={false}
                error={issueAt(issues, `${prefix}.provider`)}
                disabled={disabled}
              />
              <Autocomplete
                id={fieldAnchorId(`${prefix}.model`)}
                label={t("model")}
                data={
                  providers.find((entry) => entry.id === profile.provider)
                    ?.models ?? []
                }
                value={profile.model}
                onChange={(model) => update(index, { model })}
                error={issueAt(issues, `${prefix}.model`)}
                disabled={disabled}
                required
              />
            </SimpleGrid>
            <Button
              type="button"
              variant="subtle"
              color="red"
              size="xs"
              leftSection={<IconTrash size={14} aria-hidden />}
              aria-label={t("removeLabel", { name: profile.id || index + 1 })}
              disabled={disabled}
              onClick={() =>
                onChange(profiles.filter((_, current) => current !== index))
              }
            >
              {t("remove")}
            </Button>
          </Group>
        );
      })}
    </FormSection>
  );
}
