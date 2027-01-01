"use client";

import { Stack } from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useState } from "react";

import type { Issues } from "@/app/_lib/issues";
import type { AgentDraft } from "../_lib/agent-form";
import {
  BUILD_SECTIONS,
  sectionCounts,
  type BuildSection,
} from "../_lib/workbench";
import {
  ModelSection,
  PermissionsSection,
  PromptSection,
  ReferencesSection,
  ToolsSection,
} from "./agent-sections";
import classes from "./agent-editor.module.css";
import { BuildNav, BuildSection as Section } from "./build-section";
import { CompletionSection } from "./completion-section";
import { InputSection } from "./input-section";
import { MemorySettingsSection } from "./memory-section";
import { OutputSection } from "./output-section";
import { RoutingSection } from "./routing-section";

/** Which Build sections are open. Held above the tab so that switching tabs keeps them. */
export function useBuildSections(initial: readonly BuildSection[]) {
  const [opened, setOpened] = useState(initial);
  const open = (section: BuildSection) =>
    setOpened((last) => (last.includes(section) ? last : [...last, section]));
  const toggle = (section: BuildSection) =>
    setOpened((last) =>
      last.includes(section)
        ? last.filter((entry) => entry !== section)
        : [...last, section],
    );
  return { opened, open, toggle };
}

export function BuildTab({
  sections,
  counts,
  fields,
  items,
  agents,
  toolboxes,
  providers,
  selfID,
}: {
  sections: ReturnType<typeof useBuildSections>;
  counts: Partial<Record<BuildSection | "settings", number>>;
  fields: {
    draft: AgentDraft;
    onChange: (patch: Partial<AgentDraft>) => void;
    issues: Issues;
    disabled: boolean;
  };
  items: Registry.Item[];
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  providers: Provider.Info[];
  selfID?: string;
}) {
  const t = useTranslations("Agents");
  const prompts = items.filter((item) => item.kind === "prompt");
  const summaries = sectionCounts(fields.draft);
  const titles: Record<BuildSection, string> = {
    instructions: t("workbench.sections.instructions"),
    model: t("sections.model"),
    tools: t("sections.tools"),
    references: t("workbench.sections.references"),
    io: t("workbench.sections.io"),
    completion: t("completion.title"),
    memory: t("tabs.memory"),
    permissions: t("sections.permissions"),
  };
  /** Props of one Build section; optional ones pass what they hold and start closed. */
  const sectionProps = (section: BuildSection, summary?: string) => ({
    id: section,
    title: titles[section],
    summary,
    opened: sections.opened.includes(section) || Boolean(counts[section]),
    onToggle: () => sections.toggle(section),
  });
  return (
    <div className={classes.build}>
      <BuildNav
        label={t("workspace.sections")}
        links={BUILD_SECTIONS.map((section) => ({
          id: section,
          label: titles[section],
          count: counts[section],
        }))}
        onSelect={(section) => sections.open(section as BuildSection)}
      />
      <Stack gap="lg" miw={0}>
        <Section {...sectionProps("instructions")}>
          <PromptSection {...fields} prompts={prompts} />
        </Section>
        <Section {...sectionProps("model")}>
          <ModelSection {...fields} providers={providers} />
          <RoutingSection {...fields} prompts={prompts} />
        </Section>
        <Section
          {...sectionProps(
            "tools",
            t("workbench.summary.tools", { count: summaries.tools }),
          )}
        >
          <ToolsSection {...fields} toolboxes={toolboxes} />
        </Section>
        <Section
          {...sectionProps(
            "references",
            t("workbench.summary.added", { count: summaries.references }),
          )}
        >
          <ReferencesSection
            {...fields}
            items={items}
            agents={agents}
            selfID={selfID}
          />
        </Section>
        <Section
          {...sectionProps(
            "io",
            t("workbench.summary.declared", { count: summaries.io }),
          )}
        >
          <InputSection {...fields} />
          <OutputSection {...fields} />
        </Section>
        <Section
          {...sectionProps(
            "completion",
            t(
              summaries.completion
                ? "workbench.summary.on"
                : "workbench.summary.off",
            ),
          )}
        >
          <CompletionSection {...fields} providers={providers} />
        </Section>
        <Section
          {...sectionProps(
            "memory",
            t(
              summaries.memory
                ? "workbench.summary.on"
                : "workbench.summary.off",
            ),
          )}
        >
          <MemorySettingsSection {...fields} />
        </Section>
        <Section
          {...sectionProps(
            "permissions",
            t("workbench.summary.permissions", {
              count: summaries.permissions,
            }),
          )}
        >
          <PermissionsSection {...fields} />
        </Section>
      </Stack>
    </div>
  );
}
