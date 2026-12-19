"use client";

import { useTranslations } from "next-intl";

import type { RollbackImpact } from "../../_lib/toolbox-diff";
import { ReferenceList } from "./reference-list";
import type { NavigateHandler } from "./types";

export function RollbackImpactList({
  impact,
  onNavigate,
}: {
  impact: RollbackImpact;
  onNavigate?: NavigateHandler;
}) {
  const t = useTranslations("Toolboxes.versions");
  const entries = [
    ...impact.atCurrentPublished.map((reference) => ({
      reference,
      group: t("rollback.currentPublished", {
        version: impact.currentPublished ?? "?",
      }),
    })),
    ...impact.alreadyAtTarget.map((reference) => ({
      reference,
      group: t("rollback.alreadyTarget", { version: impact.target }),
    })),
    ...impact.other.map((reference) => ({
      reference,
      group: t("rollback.other"),
    })),
  ];
  return (
    <ReferenceList
      entries={entries}
      emptyText={t("rollback.noReferences")}
      onNavigate={onNavigate}
    />
  );
}
