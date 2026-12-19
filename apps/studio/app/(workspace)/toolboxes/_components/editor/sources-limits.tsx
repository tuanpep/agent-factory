"use client";

import {
  Button,
  Collapse,
  NumberInput,
  SimpleGrid,
  Stack,
} from "@mantine/core";
import { IconChevronDown } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import type { Issues } from "@/app/_lib/issues";
import type { ApiSourceDraft } from "../../_lib/toolbox-form";

export function LimitsGroup({
  source,
  index,
  issues,
  readOnly,
  onUpdate,
}: {
  source: ApiSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  onUpdate: (patch: Partial<ApiSourceDraft>) => void;
}) {
  const t = useTranslations("Toolboxes.limits");
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const at = `sources.${index}.limits`;

  return (
    <Stack gap="xs">
      <Button
        type="button"
        variant="subtle"
        size="xs"
        w="fit-content"
        px={0}
        leftSection={
          <IconChevronDown
            size={16}
            aria-hidden
            style={{ transform: open ? "rotate(0deg)" : "rotate(-90deg)" }}
          />
        }
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        {t("title")}
      </Button>
      <Collapse
        expanded={open}
        id={bodyId}
        transitionDuration={0}
        keepMounted={false}
      >
        <SimpleGrid cols={{ base: 1, sm: 2 }} pt="xs">
          <NumberInput
            id={fieldAnchorId(`${at}.timeoutMs`)}
            label={t("timeoutMs")}
            value={source.timeoutMs}
            onChange={(timeoutMs) => onUpdate({ timeoutMs })}
            min={1}
            allowDecimal={false}
            error={issues[`${at}.timeoutMs`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.maxRequestBytes`)}
            label={t("maxRequestBytes")}
            value={source.maxRequestBytes}
            onChange={(maxRequestBytes) => onUpdate({ maxRequestBytes })}
            min={1}
            allowDecimal={false}
            error={issues[`${at}.maxRequestBytes`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.maxResponseBytes`)}
            label={t("maxResponseBytes")}
            value={source.maxResponseBytes}
            onChange={(maxResponseBytes) => onUpdate({ maxResponseBytes })}
            min={1}
            allowDecimal={false}
            error={issues[`${at}.maxResponseBytes`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.maxRedirects`)}
            label={t("maxRedirects")}
            value={source.maxRedirects}
            onChange={(maxRedirects) => onUpdate({ maxRedirects })}
            min={0}
            allowDecimal={false}
            error={issues[`${at}.maxRedirects`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.retries`)}
            label={t("retries")}
            description={t("retriesHint")}
            value={source.retries}
            onChange={(retries) => onUpdate({ retries })}
            min={0}
            allowDecimal={false}
            error={issues[`${at}.retries`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.rateLimitPerMinute`)}
            label={t("rateLimitPerMinute")}
            description={t("rateLimitHint")}
            value={source.rateLimitPerMinute}
            onChange={(rateLimitPerMinute) => onUpdate({ rateLimitPerMinute })}
            min={0}
            allowDecimal={false}
            error={issues[`${at}.rateLimitPerMinute`]}
            disabled={readOnly}
          />
        </SimpleGrid>
      </Collapse>
    </Stack>
  );
}
