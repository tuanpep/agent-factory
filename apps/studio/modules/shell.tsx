"use client";

import {
  ActionIcon,
  AppShell,
  Badge,
  Burger,
  Button,
  Drawer,
  Group,
  Modal,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
  useMantineTheme,
} from "@mantine/core";
import { useDisclosure, useLocalStorage, useMediaQuery } from "@mantine/hooks";
import {
  IconBooks,
  IconFileDownload,
  IconKey,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconListCheck,
  IconRobot,
  IconSettings,
  IconShieldLock,
  IconTool,
  IconUsers,
  type Icon,
} from "@tabler/icons-react";
import { AppHeader } from "@xone/ui/components/app-header";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";

import { useAuth } from "./auth/auth-context";

type NavigationItem = { href: string; label: string; icon: Icon };

const NAV_WIDTH = 220;
const RAIL_WIDTH = 52;

function navigationItems(role: Auth.User["role"]): NavigationItem[] {
  const items: NavigationItem[] = [
    { href: "/agents", label: "agents", icon: IconRobot },
    { href: "/toolboxes", label: "toolboxes", icon: IconTool },
    { href: "/catalog", label: "catalog", icon: IconBooks },
    { href: "/registry", label: "registry", icon: IconBooks },
    { href: "/ceiling", label: "ceiling", icon: IconShieldLock },
    { href: "/secrets", label: "secrets", icon: IconKey },
  ];
  if (role === "admin") {
    items.push(
      { href: "/reviews", label: "reviews", icon: IconListCheck },
      { href: "/users", label: "users", icon: IconUsers },
      { href: "/audit", label: "audit", icon: IconFileDownload },
    );
  }
  return items;
}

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

export function Shell({
  children,
  settings,
}: {
  children: ReactNode;
  settings: ReactNode;
}) {
  const t = useTranslations("Shell");
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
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
  const navigation = navigationItems(user.role);

  function signOut() {
    setLoggingOut(true);
    void logout().finally(() => setLoggingOut(false));
  }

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
                <IconTool size={14} />
              </ThemeIcon>
            </>
          }
          trailing={
            <Group gap="xs" wrap="nowrap">
              <Text size="xs" fw={500} visibleFrom="sm">
                {user.name}
              </Text>
              <Badge variant="light" size="xs">
                {t(`roles.${user.role}`)}
              </Badge>
              <Button
                size="xs"
                variant="subtle"
                loading={loggingOut}
                onClick={signOut}
              >
                {t("logout")}
              </Button>
            </Group>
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
