"use client";

import {
  Button,
  Group,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { Provider } from "@xone/contracts/provider";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { issueAt, type Issues } from "@/app/_lib/issues";
import {
  blankService,
  type ServiceDraft,
} from "../_lib/processing-settings";

export function ProcessingSection({
  mode,
  services,
  issues,
  disabled,
  onMode,
  onServices,
}: {
  mode: "observe" | "enforce";
  services: ServiceDraft[];
  issues: Issues;
  disabled: boolean;
  onMode: (mode: "observe" | "enforce") => void;
  onServices: (services: ServiceDraft[]) => void;
}) {
  const t = useTranslations("Settings.processing");
  const [providers, setProviders] = useState<Provider.Detail[]>([]);
  useEffect(() => {
    void client.provider.list().then(setProviders);
  }, []);
  const listed = new Set(services.map((service) => service.host));
  const unstated = [...new Set(providers.map(Provider.host))].filter(
    (host) => !listed.has(host),
  );
  const update = (index: number, patch: Partial<ServiceDraft>) =>
    onServices(
      services.map((service, at) =>
        at === index ? { ...service, ...patch } : service,
      ),
    );

  return (
    <FormSection
      id="processing-settings"
      title={t("title")}
      actions={
        <Button
          type="button"
          variant="default"
          leftSection={<IconPlus size={16} aria-hidden />}
          disabled={disabled}
          onClick={() => onServices([...services, blankService()])}
        >
          {t("add")}
        </Button>
      }
    >
      <Text size="sm" c="dimmed">
        {t("hint")}
      </Text>
      <Select
        label={t("mode")}
        description={t("modeHint")}
        data={[
          { value: "observe", label: t("observe") },
          { value: "enforce", label: t("enforce") },
        ]}
        value={mode}
        onChange={(value) =>
          onMode(value === "enforce" ? "enforce" : "observe")
        }
        allowDeselect={false}
        disabled={disabled}
      />
      {unstated.map((host) => (
        <Group key={host} justify="space-between" gap="sm">
          <Text size="sm">{t("notStated", { host })}</Text>
          <Button
            type="button"
            variant="subtle"
            size="xs"
            disabled={disabled}
            onClick={() => onServices([...services, blankService(host)])}
          >
            {t("state", { host })}
          </Button>
        </Group>
      ))}
      {services.map((service, index) => {
        const prefix = `services.${index}`;
        return (
          <Paper
            key={index}
            withBorder
            p="md"
            role="group"
            aria-label={service.host || t("service")}
          >
            <Stack gap="md">
              {(["host", "location", "operator"] as const).map((field) => (
                <TextInput
                  key={field}
                  id={fieldAnchorId(`${prefix}.${field}`)}
                  label={t(field)}
                  autoComplete="off"
                  value={service[field]}
                  onChange={(event) =>
                    update(index, { [field]: event.currentTarget.value })
                  }
                  error={issueAt(issues, `${prefix}.${field}`)}
                  disabled={disabled}
                  required={field === "host"}
                />
              ))}
              <Group justify="space-between" gap="sm">
                <Switch
                  label={t("approved")}
                  checked={service.approved}
                  onChange={(event) =>
                    update(index, { approved: event.currentTarget.checked })
                  }
                  disabled={disabled}
                />
                <Button
                  type="button"
                  variant="subtle"
                  color="red"
                  size="xs"
                  leftSection={<IconTrash size={14} aria-hidden />}
                  disabled={disabled}
                  aria-label={t("removeLabel", {
                    host: service.host || t("service"),
                  })}
                  onClick={() =>
                    onServices(services.filter((_, at) => at !== index))
                  }
                >
                  {t("remove")}
                </Button>
              </Group>
            </Stack>
          </Paper>
        );
      })}
    </FormSection>
  );
}
