"use client";

import {
  ActionIcon,
  AppShell,
  Burger,
  Drawer,
  Modal,
  NavLink,
  ScrollArea,
  Stack,
  ThemeIcon,
  Tooltip,
  useMantineTheme,
} from "@mantine/core";
import { useDisclosure, useLocalStorage, useMediaQuery } from "@mantine/hooks";
import {
  type Icon,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconSettings,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { AppHeader } from "./app-header";

/** `label` is a key under `Shell.nav` in the app's messages. */
export type NavigationItem = { href: string; label: string; icon: Icon };

const NAV_WIDTH = 220;
const RAIL_WIDTH = 52;

function isActive(pathname: string, href: string) {
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`);
}

function Navigation({
  items,
  collapsed = false,
  onNavigate,
}: {
  items: NavigationItem[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const t = useTranslations("Shell.nav");

  return (
    <Stack gap={2}>
      {items.map(({ href, label, icon: ItemIcon }) => {
        const active = isActive(pathname, href);
        const link = (
          <NavLink
            key={href}
            py={0}
            component={Link}
            href={href}
            label={collapsed ? undefined : t(label)}
            aria-label={collapsed ? t(label) : undefined}
            leftSection={<ItemIcon size={18} aria-hidden />}
            active={active}
            aria-current={active ? "page" : undefined}
            onNavigate={onNavigate}
          />
        );
        return collapsed ? (
          <Tooltip key={href} label={t(label)} position="right">
            {link}
          </Tooltip>
        ) : (
          link
        );
      })}
    </Stack>
  );
}

/** The bottom entry that opens the settings dialog. */
function SettingsItem({
  collapsed = false,
  onClick,
}: {
  collapsed?: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("Shell");
  const link = (
    <NavLink
      py={0}
      component="button"
      type="button"
      label={collapsed ? undefined : t("settings")}
      aria-label={collapsed ? t("settings") : undefined}
      aria-haspopup="dialog"
      leftSection={<IconSettings size={18} aria-hidden />}
      onClick={onClick}
    />
  );
  return collapsed ? (
    <Tooltip label={t("settings")} position="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

export function WorkspaceShell({
  children,
  navigation,
  logo: Logo,
  settings,
}: {
  children: ReactNode;
  navigation: NavigationItem[];
  logo: Icon;
  /** The body of the settings dialog. */
  settings: ReactNode;
}) {
  const t = useTranslations("Shell");
  const theme = useMantineTheme();
  const desktop = useMediaQuery(`(min-width: ${theme.breakpoints.sm})`);
  const [opened, { open, close }] = useDisclosure(false);
  const [collapsed, setCollapsed] = useLocalStorage({
    key: "console-nav-collapsed",
    defaultValue: false,
    getInitialValueInEffect: true,
  });
  const [settingsOpened, settingsDialog] = useDisclosure(false);
  const toggleLabel = collapsed
    ? t("expandNavigation")
    : t("collapseNavigation");

  return (
    <AppShell
      header={{ height: 48 }}
      navbar={{
        width: collapsed ? RAIL_WIDTH : NAV_WIDTH,
        breakpoint: "sm",
        collapsed: { mobile: true },
      }}
      padding="lg"
    >
      <AppShell.Header>
        <AppHeader
          leading={
            <>
              <Burger
                hiddenFrom="sm"
                size="sm"
                opened={opened && !desktop}
                onClick={open}
                aria-label={t("openNavigation")}
                aria-expanded={opened && !desktop}
                aria-haspopup="dialog"
              />
              <ThemeIcon size={24} radius="md" variant="filled" aria-hidden>
                <Logo size={14} />
              </ThemeIcon>
            </>
          }
        />
      </AppShell.Header>
      <AppShell.Navbar
        p={collapsed ? 6 : "sm"}
        visibleFrom="sm"
        aria-label={t("navigation")}
      >
        <AppShell.Section grow component={ScrollArea}>
          <Suspense fallback={null}>
            <Navigation items={navigation} collapsed={collapsed} />
          </Suspense>
        </AppShell.Section>
        <AppShell.Section pt="xs">
          <SettingsItem collapsed={collapsed} onClick={settingsDialog.open} />
          <Tooltip label={toggleLabel} position="right">
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              onClick={() => setCollapsed((value) => !value)}
              aria-label={toggleLabel}
              aria-expanded={!collapsed}
            >
              {collapsed ? (
                <IconLayoutSidebarLeftExpand size={18} aria-hidden />
              ) : (
                <IconLayoutSidebarLeftCollapse size={18} aria-hidden />
              )}
            </ActionIcon>
          </Tooltip>
        </AppShell.Section>
      </AppShell.Navbar>
      <AppShell.Main id="main-content" tabIndex={-1}>
        {children}
      </AppShell.Main>
      <Drawer
        opened={opened && !desktop}
        onClose={close}
        size={260}
        closeButtonProps={{ "aria-label": t("closeNavigation") }}
      >
        <nav aria-label={t("navigation")}>
          <Suspense fallback={null}>
            <Navigation items={navigation} onNavigate={close} />
          </Suspense>
        </nav>
        <SettingsItem
          onClick={() => {
            close();
            settingsDialog.open();
          }}
        />
      </Drawer>
      <Modal
        opened={settingsOpened}
        onClose={settingsDialog.close}
        title={t("settings")}
        size="54rem"
        centered
        fullScreen={desktop === false}
        closeButtonProps={{ "aria-label": t("closeSettings") }}
      >
        {settings}
      </Modal>
    </AppShell>
  );
}
