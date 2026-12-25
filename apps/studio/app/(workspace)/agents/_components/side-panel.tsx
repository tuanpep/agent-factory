"use client";

import { SegmentedControl, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

/** The panel beside the form: try the draft, or read what will run. The choice outlives the panel being hidden. */
export function useSidePanel(initial: "test" | "effective") {
  const t = useTranslations("Agents");
  const [mode, setMode] = useState(initial);
  return (content: { test: () => ReactNode; effective: () => ReactNode }) => ({
    label: t("workbench.side"),
    content: (
      <Stack gap="md">
        <SegmentedControl
          // Choosing a panel is not an action, so the selected one stays neutral.
          vars={() => ({
            root: {
              "--sc-color": "var(--mantine-color-body)",
              "--sc-label-color": "var(--mantine-color-text)",
              "--sc-shadow": "var(--mantine-shadow-xs)",
              "--sc-radius": undefined,
              "--sc-padding": undefined,
              "--sc-font-size": undefined,
              "--sc-transition-duration": undefined,
              "--sc-transition-timing-function": undefined,
            },
          })}
          aria-label={t("workbench.side")}
          value={mode}
          onChange={(value) => setMode(value as "test" | "effective")}
          data={[
            { value: "test", label: t("workbench.tryIt") },
            { value: "effective", label: t("workbench.whatWillRun") },
          ]}
        />
        {content[mode]()}
      </Stack>
    ),
  });
}
