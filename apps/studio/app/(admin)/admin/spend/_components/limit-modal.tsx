"use client";

import { Button, Group, Modal, NumberInput, Stack, Text } from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { amount } from "../_lib/quotas";

export function LimitModal({
  name,
  value,
  pending,
  onSave,
  onClose,
}: {
  name: string;
  value: Settings.Quota;
  pending: boolean;
  onSave: (limit: Settings.Quota) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Spend");
  const [daily, setDaily] = useState<number | string>(value.daily ?? "");
  const [monthly, setMonthly] = useState<number | string>(value.monthly ?? "");

  function submit(event: FormEvent) {
    event.preventDefault();
    const day = amount(daily);
    const month = amount(monthly);
    onSave({
      ...(day === undefined ? {} : { daily: day }),
      ...(month === undefined ? {} : { monthly: month }),
    });
  }

  return (
    <Modal opened onClose={onClose} title={t("editTitle", { name })}>
      <form onSubmit={submit}>
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t("editHint")}
          </Text>
          <NumberInput
            label={t("daily")}
            value={daily}
            onChange={setDaily}
            min={0}
            allowNegative={false}
            decimalScale={4}
            prefix="$"
          />
          <NumberInput
            label={t("monthly")}
            value={monthly}
            onChange={setMonthly}
            min={0}
            allowNegative={false}
            decimalScale={4}
            prefix="$"
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {t("save")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
