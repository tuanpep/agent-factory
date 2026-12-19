"use client";

import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Divider,
  Drawer,
  Group,
  NavLink,
  Popover,
  ScrollArea,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
  useMantineTheme,
} from "@mantine/core";
import { useDisclosure, useLocalStorage, useMediaQuery } from "@mantine/hooks";
import {
  IconKey,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconSelector,
  IconSettings,
  IconTool,
} from "@tabler/icons-react";
import { AppHeader } from "@xone/ui/components/app-header";
import { SettingsDialog } from "@xone/ui/components/settings-dialog";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { ChangePasswordDialog } from "@/app/_components/auth/change-password-dialog";
import { navigationGroups, type NavigationGroup } from "./shell-nav";

const NAV_WIDTH = 220;
const RAIL_WIDTH = 52;

const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

function isActive(pathname: string, href: string) {
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`);
}

/** Moves focus to the content on client-side route changes and announces the new page title. */
function RouteAnnouncer() {
  const pathname = usePathname();
  const initial = useRef(true);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (initial.current) {
      initial.current = false;
      return;
    }
    setAnnouncement(document.title);
    document.getElementById("main-content")?.focus();
  }, [pathname]);

  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      style={VISUALLY_HIDDEN}
    >
      {announcement}
    </span>
  );
}

function NavigationSkeleton() {
  return (
    <Stack gap={6} px="xs" py="sm" aria-hidden>
      <Skeleton height={12} width={64} />
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} height={28} radius="sm" />
      ))}
    </Stack>
  );
}

function Navigation({
  groups,
  collapsed = false,
  onNavigate,
}: {
  groups: NavigationGroup[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const t = useTranslations("Shell.nav");
  const tGroup = useTranslations("Shell.groups");

  return (
    <Stack gap="lg">
      {groups.map((group, index) => {
        const label = group.labelKey ? tGroup(group.labelKey) : undefined;
        return (
          <div key={group.key} role="group" aria-label={label}>
            {label && !collapsed ? (
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" px="xs" pb={4}>
                {label}
              </Text>
            ) : collapsed && index > 0 ? (
              <Divider my={6} />
            ) : null}
            <Stack gap="sm">
              {group.items.map(({ href, label: itemLabel, icon: ItemIcon }) => {
                const active = isActive(pathname, href);
                const link = (
                  <NavLink
                    key={href}
                    py={0}
                    component={Link}
                    href={href}
                    label={collapsed ? undefined : t(itemLabel)}
                    aria-label={collapsed ? t(itemLabel) : undefined}
                    leftSection={<ItemIcon size={18} aria-hidden />}
                    active={active}
                    aria-current={active ? "page" : undefined}
                    onNavigate={onNavigate}
                  />
                );
                return collapsed ? (
                  <Tooltip key={href} label={t(itemLabel)} position="right">
                    {link}
                  </Tooltip>
                ) : (
                  link
                );
              })}
            </Stack>
          </div>
        );
      })}
    </Stack>
  );
}

/** The sidebar footer account trigger: avatar and user info, opening a popover. */
function Account({
  collapsed = false,
  user,
  loggingOut,
  onSettings,
  onChangePassword,
  onLogout,
}: {
  collapsed?: boolean;
  user: Auth.User;
  loggingOut: boolean;
  onSettings: () => void;
  onChangePassword: () => void;
  onLogout: () => void;
}) {
  const t = useTranslations("Shell");
  const [opened, setOpened] = useState(false);
  const trigger = (
    <NavLink
      py={0}
      component="button"
      type="button"
      label={collapsed ? undefined : user.name}
      description={collapsed ? undefined : user.email}
      aria-label={t("accountMenu")}
      aria-haspopup="dialog"
      aria-expanded={opened}
      title={collapsed ? t("accountMenu") : undefined}
      leftSection={
        <Avatar
          name={user.name}
          size={28}
          color="initials"
          aria-hidden="true"
        />
      }
      rightSection={
        collapsed ? undefined : <IconSelector size={14} aria-hidden />
      }
      onClick={() => setOpened((value) => !value)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && opened) {
          event.preventDefault();
          setOpened(false);
        }
      }}
    />
  );

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="top-start"
      width={250}
      shadow="md"
      withinPortal
      returnFocus
    >
      <Popover.Target>{trigger}</Popover.Target>
      <Popover.Dropdown p="xs">
        <Stack gap="sm">
          <Group gap="sm" wrap="nowrap" px="xs" pt="xs">
            <Avatar
              name={user.name}
              size={36}
              color="initials"
              aria-hidden="true"
            />
            <Stack gap={0} miw={0}>
              <Text size="sm" fw={600} truncate>
                {user.name}
              </Text>
              <Text size="xs" c="dimmed" truncate>
                {user.email}
              </Text>
              <Badge variant="light" size="xs" w="fit-content" mt={4}>
                {t(`roles.${user.role}`)}
              </Badge>
            </Stack>
          </Group>
          <Divider />
          <NavLink
            py={0}
            component="button"
            type="button"
            label={t("settings")}
            leftSection={<IconSettings size={16} aria-hidden />}
            onClick={() => {
              setOpened(false);
              onSettings();
            }}
          />
          <NavLink
            py={0}
            component="button"
            type="button"
            label={t("changePassword")}
            leftSection={<IconKey size={16} aria-hidden />}
            onClick={() => {
              setOpened(false);
              onChangePassword();
            }}
          />
          <NavLink
            py={0}
            component="button"
            type="button"
            label={t("logout")}
            leftSection={<IconLogout size={16} aria-hidden />}
            disabled={loggingOut}
            onClick={() => {
              setOpened(false);
              onLogout();
            }}
          />
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

export function Shell({ children }: { children: ReactNode }) {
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
  const [passwordOpened, passwordDialog] = useDisclosure(false);
  const toggleLabel = collapsed
    ? t("expandNavigation")
    : t("collapseNavigation");
  const groups = navigationGroups(user.role);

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
              <ThemeIcon size={28} radius="sm" variant="light" aria-hidden>
                <IconTool size={16} />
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
          <Suspense fallback={<NavigationSkeleton />}>
            <Navigation groups={groups} collapsed={collapsed} />
          </Suspense>
        </AppShell.Section>
        <AppShell.Section pt="xs">
          <Account
            collapsed={collapsed}
            user={user}
            loggingOut={loggingOut}
            onSettings={settingsDialog.open}
            onChangePassword={passwordDialog.open}
            onLogout={signOut}
          />
          <Group justify={collapsed ? "center" : "flex-end"} pt="xs">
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
          </Group>
        </AppShell.Section>
      </AppShell.Navbar>
      <AppShell.Main id="main-content" tabIndex={-1}>
        <RouteAnnouncer />
        {children}
      </AppShell.Main>
      <Drawer
        opened={opened && !desktop}
        onClose={close}
        size={260}
        closeButtonProps={{ "aria-label": t("closeNavigation") }}
      >
        <nav aria-label={t("navigation")}>
          <Suspense fallback={<NavigationSkeleton />}>
            <Navigation groups={groups} onNavigate={close} />
          </Suspense>
        </nav>
        <Box mt="lg">
          <Account
            user={user}
            loggingOut={loggingOut}
            onSettings={() => {
              close();
              settingsDialog.open();
            }}
            onChangePassword={() => {
              close();
              passwordDialog.open();
            }}
            onLogout={() => {
              close();
              signOut();
            }}
          />
        </Box>
      </Drawer>
      <SettingsDialog opened={settingsOpened} onClose={settingsDialog.close} />
      <ChangePasswordDialog
        opened={passwordOpened}
        onClose={passwordDialog.close}
      />
    </AppShell>
  );
}
