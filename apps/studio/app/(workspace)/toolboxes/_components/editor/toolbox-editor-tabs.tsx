"use client";

import { Badge } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useTranslations } from "next-intl";

import { SectionTabs } from "@/app/_components/section-tabs";
import type { Issues, PathLabelOptions } from "@/app/_lib/issues";
import { GeneralPanel } from "./general-panel";
import { OperationsPanel } from "./operations-panel";
import { SourcesPanel } from "./sources-panel";
import { validationTabCounts, type ToolboxTab } from "../../_lib/tabs";
import type {
  ExpectedVersions,
  SourceDraft,
  ToolboxDraft,
} from "../../_lib/toolbox-form";
import { TestPanel } from "../test/test-panel";
import { VersionsPanel } from "../versions/versions-panel";

export type ToolboxEditorTabsProps = {
  tab: ToolboxTab;
  onTabChange: (next: string) => void;
  draft: ToolboxDraft;
  issues: Issues;
  validation?: Toolbox.Validation;
  labels: PathLabelOptions;
  canManage: boolean;
  isNew: boolean;
  secretNames: string[];
  detail?: Toolbox.Detail;
  expected: ExpectedVersions;
  revision: string;
  dirty: boolean;
  selectedOperation?: string;
  busy: boolean;
  user: Auth.User;
  onDraftChange: (next: ToolboxDraft) => void;
  onSourcesChange: (sources: SourceDraft[]) => void;
  onOperationSelect: (value: string | undefined) => void;
  onImported: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onNavigate?: (event: { preventDefault: () => void }) => void;
};

/** Section tabs for the toolbox editor with the panels that own each part of the draft. */
export function ToolboxEditorTabs({
  tab,
  onTabChange,
  draft,
  issues,
  validation,
  labels,
  canManage,
  isNew,
  secretNames,
  detail,
  expected,
  revision,
  dirty,
  selectedOperation,
  busy,
  user,
  onDraftChange,
  onSourcesChange,
  onOperationSelect,
  onImported,
  onConflict,
  onDetailChange,
  onReviewChange,
  onNavigate,
}: ToolboxEditorTabsProps) {
  const tTabs = useTranslations("Toolboxes.tabs");
  const tabCounts = validation ? validationTabCounts(validation.errors) : {};
  const badge = (count: number | undefined) =>
    count ? (
      <Badge size="sm" variant="light" color="red">
        {count}
      </Badge>
    ) : undefined;

  return (
    <SectionTabs
      ariaLabel={tTabs("label")}
      value={tab}
      onChange={onTabChange}
      items={[
        {
          value: "general",
          label: tTabs("general"),
          badge: badge(tabCounts.general),
          content: (
            <GeneralPanel
              draft={draft}
              issues={issues}
              readOnly={!canManage}
              prefixEditable={isNew && canManage}
              onChange={(patch) => onDraftChange({ ...draft, ...patch })}
            />
          ),
        },
        {
          value: "sources",
          label: tTabs("sources"),
          badge: badge(tabCounts.sources),
          content: (
            <SourcesPanel
              sources={draft.sources}
              issues={issues}
              readOnly={!canManage}
              secretNames={secretNames}
              onChange={onSourcesChange}
            />
          ),
        },
        {
          value: "operations",
          label: tTabs("operations"),
          badge: badge(tabCounts.operations),
          content: (
            <OperationsPanel
              sources={draft.sources}
              issues={issues}
              validation={validation}
              labels={labels}
              readOnly={!canManage}
              selected={selectedOperation}
              toolboxID={detail?.id}
              expectedDraftVersion={expected.draftVersion}
              revision={revision}
              dirty={dirty}
              onSelect={onOperationSelect}
              onChange={onSourcesChange}
              onImported={onImported}
              onConflict={onConflict}
            />
          ),
        },
        {
          value: "test",
          label: tTabs("test"),
          badge: badge(tabCounts.test),
          content: (
            <TestPanel
              toolboxID={detail?.id}
              draft={draft}
              lastTest={detail?.lastTest ?? null}
              canManage={canManage}
              dirty={dirty}
            />
          ),
        },
        {
          value: "versions",
          label: tTabs("versions"),
          badge: badge(tabCounts.versions),
          content: (
            <VersionsPanel
              detail={detail}
              user={user}
              expected={expected}
              dirty={dirty}
              busy={busy}
              onDetailChange={onDetailChange}
              onReviewChange={onReviewChange}
              onConflict={onConflict}
              onNavigate={onNavigate}
            />
          ),
        },
      ]}
    />
  );
}
