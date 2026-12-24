"use client";

import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Menu,
  ScrollArea,
  SegmentedControl,
  Stack,
  Tabs,
  Text,
} from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import {
  IconCopy,
  IconDots,
  IconDownload,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { PageContainer, type PageWidth } from "./page-container";
import { SaveStatus, type SaveState } from "./save-status";
import { SectionTabList, SectionTabsRoot } from "./section-tabs";
import classes from "./workbench-frame.module.css";

/** The five tabs, in the order they show. A type fills only the ones it supports. */
export const WORKBENCH_TABS = [
  "build",
  "test",
  "release",
  "operate",
  "settings",
] as const;

export type WorkbenchTab = (typeof WORKBENCH_TABS)[number];

/** One panel inside a tab. `value` is what the feature keeps in the URL, so old `?tab=` links keep working. */
export type WorkbenchSection = {
  value: string;
  label: string;
  /** Problems that need a decision. Zero and undefined show nothing. */
  count?: number;
  content: ReactNode;
};

export type WorkbenchTabs = {
  groups: Partial<Record<WorkbenchTab, WorkbenchSection[]>>;
  /** The active section's value; an unknown one shows the first section. */
  value: string;
  onChange: (value: string) => void;
};

/** The one filled button on the page. With `submit` it submits the surrounding form. */
export type WorkbenchAction = {
  label: string;
  submit?: boolean;
  onClick?: () => void;
  loading?: boolean;
  disabled?: boolean;
  title?: string;
};

export type WorkbenchMenuItem = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Shown under a disabled item, so the reason is readable without hovering. */
  disabledReason?: string;
};

export type WorkbenchMenu = {
  export?: WorkbenchMenuItem;
  copy?: WorkbenchMenuItem;
  delete?: WorkbenchMenuItem;
};

const MENU = [
  { key: "export", Icon: IconDownload, color: undefined },
  { key: "copy", Icon: IconCopy, color: undefined },
  { key: "delete", Icon: IconTrash, color: "red" },
] as const;

/**
 * The page shared by library items, agents and toolboxes: header with one status line, one primary action and an
 * overflow menu, then at most five tabs directly above the content. It knows nothing about any of them: the feature
 * passes in its words, actions and panels, and owns its form, dialogs and dirty guard.
 */
export function WorkbenchFrame({
  width = "agent",
  title,
  breadcrumbs,
  health,
  status,
  saveStatus,
  primary,
  menu,
  tabs,
  notices,
  aside,
  children,
}: {
  width?: PageWidth;
  title: ReactNode;
  breadcrumbs?: ReactNode;
  /** Badges beside the name: kind, readiness. */
  health?: ReactNode;
  /** One plain sentence on what is live and what is not. */
  status?: string;
  saveStatus?: { state: SaveState; error?: string };
  primary?: WorkbenchAction;
  menu?: WorkbenchMenu;
  tabs?: WorkbenchTabs;
  /** Alerts that apply to every tab, shown above the panel. */
  notices?: ReactNode;
  /** A panel beside the content, such as a test session. The feature decides when there is room for it. */
  aside?: { label: string; content: ReactNode };
  /** The content of a page without tabs, such as a new item. */
  children?: ReactNode;
}) {
  const t = useTranslations("Workbench");
  const items = MENU.flatMap((entry) => {
    const item = menu?.[entry.key];
    return item ? [{ ...entry, ...item }] : [];
  });
  const groups = WORKBENCH_TABS.flatMap((tab) => {
    const sections = tabs?.groups[tab];
    return sections?.length ? [{ tab, sections }] : [];
  });
  const current =
    groups.find((group) =>
      group.sections.some((section) => section.value === tabs?.value),
    ) ?? groups[0];
  const section =
    current?.sections.find((entry) => entry.value === tabs?.value) ??
    current?.sections[0];

  const actions =
    (saveStatus && saveStatus.state !== "clean") ||
    primary ||
    items.length > 0 ? (
      <>
        {saveStatus && <SaveStatus {...saveStatus} />}
        {primary && (
          <Button
            type={primary.submit ? "submit" : "button"}
            variant="filled"
            onClick={primary.onClick}
            loading={primary.loading}
            disabled={primary.disabled}
            title={primary.title}
            className="studio-touch"
          >
            {primary.label}
          </Button>
        )}
        {items.length > 0 && (
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon
                type="button"
                variant="default"
                size="input-sm"
                aria-label={t("more")}
                className="studio-touch"
              >
                <IconDots size={16} aria-hidden />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {items.map(({ key, Icon, color, ...item }) => (
                <Menu.Item
                  key={key}
                  color={color}
                  leftSection={<Icon size={16} aria-hidden />}
                  disabled={item.disabled}
                  onClick={item.onClick}
                >
                  {item.label}
                  {item.disabled && item.disabledReason && (
                    <Text size="xs" maw={280}>
                      {item.disabledReason}
                    </Text>
                  )}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        )}
      </>
    ) : undefined;

  const header = (
    <Box className={classes.header}>
      <PageHeader title={title} meta={health} actions={actions} />
      {status && (
        <Text size="sm" c="dimmed" mt={4}>
          {status}
        </Text>
      )}
    </Box>
  );

  const body = (
    <Stack gap="lg" miw={0}>
      {notices}
      {section && current ? (
        <Tabs.Panel value={current.tab}>
          <Stack gap="lg">
            {current.sections.length > 1 && (
              <ScrollArea type="auto" scrollbarSize={4}>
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
                  aria-label={t(`tabs.${current.tab}`)}
                  value={section.value}
                  onChange={(value) => tabs?.onChange(value)}
                  data={current.sections.map((entry) => ({
                    value: entry.value,
                    label: entry.count
                      ? `${entry.label} (${entry.count})`
                      : entry.label,
                  }))}
                />
              </ScrollArea>
            )}
            <div key={section.value}>{section.content}</div>
          </Stack>
        </Tabs.Panel>
      ) : (
        children
      )}
    </Stack>
  );

  const content = aside ? (
    <div className={classes.split}>
      {body}
      <aside className={classes.aside} aria-label={aside.label}>
        {aside.content}
      </aside>
    </div>
  ) : (
    body
  );

  const list = tabs &&
    current && {
      items: groups.map(({ tab, sections }) => {
        const count = sections.reduce(
          (sum, entry) => sum + (entry.count ?? 0),
          0,
        );
        return {
          value: tab,
          label: t(`tabs.${tab}`),
          badge: count ? (
            <Badge size="sm" variant="light" color="red">
              {count}
            </Badge>
          ) : undefined,
        };
      }),
      value: current.tab,
      onChange: (tab: string) => {
        const first = groups.find((group) => group.tab === tab)?.sections[0];
        if (first) tabs.onChange(first.value);
      },
      ariaLabel: t("sections"),
    };

  return (
    <PageContainer variant={width}>
      <Stack gap="md">
        {breadcrumbs}
        {header}
        {list ? (
          <SectionTabsRoot tabs={list}>
            <Stack gap="lg">
              <SectionTabList tabs={list} />
              {content}
            </Stack>
          </SectionTabsRoot>
        ) : (
          content
        )}
      </Stack>
    </PageContainer>
  );
}
