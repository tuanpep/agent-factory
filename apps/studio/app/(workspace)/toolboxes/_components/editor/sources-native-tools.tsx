"use client";

import { Checkbox, Stack } from "@mantine/core";
import { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import type { Issues } from "@/app/_lib/issues";
import type { NativeSourceDraft } from "../../_lib/toolbox-form";

export function NativeToolsField({
  source,
  index,
  issues,
  readOnly,
  onUpdate,
}: {
  source: NativeSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  onUpdate: (patch: Partial<NativeSourceDraft>) => void;
}) {
  const t = useTranslations("Toolboxes");
  const path = `sources.${index}.tools`;

  return (
    <Checkbox.Group
      id={fieldAnchorId(path)}
      label={t("sources.nativeTools")}
      description={t("sources.nativeToolsDescription")}
      value={source.tools}
      onChange={(values) => onUpdate({ tools: values as Toolbox.NativeTool[] })}
      error={issues[path]}
      disabled={readOnly}
    >
      <Stack gap="xs" mt="xs">
        {Toolbox.NATIVE_TOOLS.map((tool) => (
          <Checkbox
            key={tool}
            value={tool}
            label={tool}
            description={t(`nativeTools.${tool}`)}
          />
        ))}
      </Stack>
    </Checkbox.Group>
  );
}
