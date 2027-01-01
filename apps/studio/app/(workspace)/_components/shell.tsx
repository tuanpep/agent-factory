"use client";

import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Button,
  Divider,
  Drawer,
  Group,
  NavLink,
  Popover,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  useMantineTheme,
} from "@mantine/core";
import { useDisclosure, useLocalStorage, useMediaQuery } from "@mantine/hooks";
import {
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconSearch,
  IconSelector,
  IconSettings,
  IconUserCog,
} from "@tabler/icons-react";
import { AppHeader } from "@xone/ui/components/app-header";
import { DuckMark } from "@xone/ui/components/duck-mark";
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

import { accountSettings } from "@/app/_components/account-source";
import { useAuth } from "@/app/_components/auth/auth-context";
import { ReauthDialog } from "@/app/_components/auth/reauth-dialog";
import { mayUseAdmin } from "@/app/_lib/admin-access";
import { memberships } from "@/app/_lib/workspace-scope";
import { adminNavigation } from "@/app/(admin)/_components/admin-nav";
import { CommandPalette } from "./palette/palette";
import { WorkspaceSwitcher } from "./workspace-switcher";
import {
  activeItem,
  navigationGroups,
  type NavigationGroup,
} from "./shell-nav";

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
  const current = activeItem(
    pathname,
    groups.flatMap((group) => group.items),
  );

  return (
    <Stack gap="lg">
      {groups.map((group, index) => {
        const label = group.labelKey ? tGroup(group.labelKey) : undefined;
        return (
          <div key={group.key} role="group" aria-label={label}>
            {label && !collapsed && group.key !== "overview" ? (
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" px="xs" pb={4}>
                {label}
              </Text>
            ) : collapsed && index > 0 ? (
              <Divider my={6} />
            ) : null}
            <Stack gap={4}>
              {group.items.map(({ href, label: itemLabel, icon: ItemIcon }) => {
                const active = href === current?.href;
                const link = (
                  <NavLink
                    key={href}
                    py={0}
                    className="studio-touch"
                    component={Link}
                    href={href}
                    label={collapsed ? undefined : t(itemLabel)}
                    aria-label={collapsed ? t(itemLabel) : undefined}
                    leftSection={<ItemIcon size={16} aria-hidden />}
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
  withinPortal = true,
  user,
  loggingOut,
  onSettings,
  onLogout,
  onNavigate,
}: {
  collapsed?: boolean;
  withinPortal?: boolean;
  user: Auth.User;
  loggingOut: boolean;
  onSettings: () => void;
  onLogout: () => void;
  onNavigate?: () => void;
}) {
  const t = useTranslations("Shell");
  const [opened, setOpened] = useState(false);
  const trigger = (
    <NavLink
      py={0}
      className="studio-touch"
      component="button"
      type="button"
      label={collapsed ? undefined : user.name}
      description={
        collapsed
          ? undefined
          : `${t(`roles.${user.role}`)} · ${t("accountSettings")}`
      }
      // Expanded, the name is the visible text, so speech input can say what it sees.
      aria-label={collapsed ? t("accountMenu") : undefined}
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
    />
  );

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="top-start"
      width={250}
      shadow="md"
      withinPortal={withinPortal}
      trapFocus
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
            className="studio-touch"
            component={Link}
            href="/security"
            label={t("accountSettings")}
            data-autofocus
            leftSection={<IconUserCog size={16} aria-hidden />}
            onClick={() => setOpened(false)}
            onNavigate={onNavigate}
          />
          <NavLink
            py={0}
            className="studio-touch"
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
            label={t("logout")}
            className="studio-touch"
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

export function Shell({
  children,
  surface = "studio",
}: {
  children: ReactNode;
  surface?: "studio" | "admin";
}) {
  const t = useTranslations("Shell");
  const tPalette = useTranslations("Palette");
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
  const [paletteOpened, setPaletteOpened] = useState(false);
  const toggleLabel = collapsed
    ? t("expandNavigation")
    : t("collapseNavigation");
  const groups =
    surface === "admin" ? adminNavigation(user) : navigationGroups(user);
  const switchHref = surface === "admin" ? "/" : "/admin";
  const switchLabel = surface === "admin" ? t("openStudio") : t("openAdmin");
  const showSwitch = surface === "admin" || mayUseAdmin(user);
  const workspaces = memberships(user);
  const pathname = usePathname();
  const active = activeItem(
    pathname,
    groups.flatMap((group) => group.items),
  );
  const tNav = useTranslations("Shell.nav");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey)
        return;
      if (event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setPaletteOpened((opened) => !opened);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const paletteTrigger = {
    onClick: () => setPaletteOpened((opened) => !opened),
    "aria-keyshortcuts": "Control+K Meta+K",
    "aria-haspopup": "dialog",
    "aria-expanded": paletteOpened,
  } as const;

  function signOut() {
    setLoggingOut(true);
    void logout().finally(() => setLoggingOut(false));
  }

  return (
    <AppShell
      header={{ height: { base: 56, sm: 48 } }}
      navbar={{
        width: collapsed ? RAIL_WIDTH : NAV_WIDTH,
        breakpoint: "sm",
        collapsed: { mobile: true },
      }}
      padding="lg"
    >
      <AppShell.Header className="studio-header">
        <AppHeader
          leading={
            <>
              <Burger
                hiddenFrom="sm"
                className="studio-touch"
                size="sm"
                opened={opened && !desktop}
                onClick={open}
                aria-label={t("openNavigation")}
                aria-expanded={opened && !desktop}
                aria-haspopup="dialog"
              />
              <Text
                hiddenFrom="sm"
                fw={600}
                className="studio-mobile-title"
                truncate
              >
                {active ? tNav(active.label) : t("accountSettings")}
              </Text>
              <Box visibleFrom="sm" lh={0}>
                <DuckMark />
              </Box>
            </>
          }
          context={
            desktop !== false && (
              <Group gap="sm" wrap="nowrap">
                <WorkspaceSwitcher workspaces={workspaces} />
                <Button
                  type="button"
                  variant="default"
                  className="studio-jump"
                  leftSection={<IconSearch size={16} aria-hidden />}
                  rightSection={<kbd aria-hidden>Ctrl K</kbd>}
                  {...paletteTrigger}
                >
                  {tPalette("open")}
                </Button>
              </Group>
            )
          }
          trailing={
            desktop === false && (
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                className="studio-touch"
                aria-label={tPalette("open")}
                {...paletteTrigger}
              >
                <IconSearch size={18} aria-hidden />
              </ActionIcon>
            )
          }
        />
      </AppShell.Header>
      <AppShell.Navbar
        p={collapsed ? 6 : "sm"}
        className="studio-navbar"
        visibleFrom="sm"
        aria-label={t("navigation")}
      >
        <AppShell.Section grow component={ScrollArea}>
          <Suspense fallback={null}>
            <Navigation groups={groups} collapsed={collapsed} />
          </Suspense>
        </AppShell.Section>
        <AppShell.Section pt="xs">
          {showSwitch && (
            <NavLink
              component={Link}
              href={switchHref}
              label={collapsed ? undefined : switchLabel}
              aria-label={collapsed ? switchLabel : undefined}
              title={collapsed ? switchLabel : undefined}
              leftSection={<IconUserCog size={16} aria-hidden />}
            />
          )}
          <Account
            collapsed={collapsed}
            user={user}
            loggingOut={loggingOut}
            onSettings={settingsDialog.open}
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
        size={280}
        title={active ? tNav(active.label) : t("navigation")}
        closeButtonProps={{
          "aria-label": t("closeNavigation"),
          className: "studio-touch",
        }}
      >
        {workspaces.length > 1 && (
          <Box mb="md">
            <WorkspaceSwitcher workspaces={workspaces} full />
          </Box>
        )}
        <nav aria-label={t("navigation")}>
          <Suspense fallback={null}>
            <Navigation groups={groups} onNavigate={close} />
          </Suspense>
        </nav>
        {showSwitch && (
          <NavLink
            mt="md"
            component={Link}
            href={switchHref}
            label={switchLabel}
            leftSection={<IconUserCog size={16} aria-hidden />}
            onClick={close}
          />
        )}
        <Box mt="lg">
          <Account
            withinPortal={false}
            onNavigate={close}
            user={user}
            loggingOut={loggingOut}
            onSettings={() => {
              close();
              settingsDialog.open();
            }}
            onLogout={() => {
              close();
              signOut();
            }}
          />
        </Box>
      </Drawer>
      <SettingsDialog
        opened={settingsOpened}
        onClose={settingsDialog.close}
        account={accountSettings}
      />
      <ReauthDialog />
      <CommandPalette
        opened={paletteOpened}
        onClose={() => setPaletteOpened(false)}
        surface={surface}
      />
    </AppShell>
  );
}
