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
  TextInput,
  ThemeIcon,
  Tooltip,
  useMantineTheme,
} from "@mantine/core";
import { useDisclosure, useLocalStorage, useMediaQuery } from "@mantine/hooks";
import {
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconSelector,
  IconSettings,
  IconSearch,
  IconTopologyStar3,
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

import { accountSettings } from "@/app/_components/account-source";
import { useAuth } from "@/app/_components/auth/auth-context";
import { ReauthDialog } from "@/app/_components/auth/reauth-dialog";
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
  return href === "/audit/runs"
    ? pathname === "/audit" || pathname.startsWith("/audit/")
    : href === "/"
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
            {label && !collapsed && group.key !== "overview" ? (
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" px="xs" pb={4}>
                {label}
              </Text>
            ) : collapsed && index > 0 ? (
              <Divider my={6} />
            ) : null}
            <Stack gap={4}>
              {group.items.map(({ href, label: itemLabel, icon: ItemIcon }) => {
                const active = isActive(pathname, href);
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
}: {
  collapsed?: boolean;
  withinPortal?: boolean;
  user: Auth.User;
  loggingOut: boolean;
  onSettings: () => void;
  onLogout: () => void;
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
            component="button"
            type="button"
            label={t("settings")}
            data-autofocus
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

function JumpTo({ groups }: { groups: NavigationGroup[] }) {
  const t = useTranslations("Shell");
  const nav = useTranslations("Shell.nav");
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState("");
  const target = useRef<HTMLButtonElement>(null);
  function setOpen(next: boolean) {
    setOpened(next);
    if (!next) setQuery("");
  }

  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k" &&
        target.current?.offsetWidth
      ) {
        event.preventDefault();
        target.current.focus();
        setOpened(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const searchable = (value: string) =>
    value
      .toLocaleLowerCase()
      .normalize("NFD")
      .replace(/\p{Mark}/gu, "")
      .replace(/đ/g, "d");
  const term = searchable(query.trim());
  const items = groups
    .flatMap((group) => group.items)
    .filter(({ label }) => searchable(nav(label)).includes(term));

  return (
    <Popover
      opened={opened}
      onChange={setOpen}
      trapFocus
      returnFocus
      position="bottom-start"
      width="target"
    >
      <Popover.Target>
        <Button
          ref={target}
          type="button"
          variant="default"
          className="studio-jump"
          leftSection={<IconSearch size={16} aria-hidden />}
          rightSection={<kbd>Ctrl K</kbd>}
          onClick={() => setOpen(!opened)}
        >
          {t("jump")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <TextInput
          aria-label={t("jump")}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          data-autofocus
        />
        <ScrollArea.Autosize mah={320} mt="sm">
          {items.length ? (
            items.map(({ href, label }) => (
              <NavLink
                key={href}
                component={Link}
                href={href}
                label={nav(label)}
                onClick={() => setOpen(false)}
              />
            ))
          ) : (
            <Text c="dimmed" px="sm">
              {t("noDestinations")}
            </Text>
          )}
        </ScrollArea.Autosize>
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
  const toggleLabel = collapsed
    ? t("expandNavigation")
    : t("collapseNavigation");
  const groups = navigationGroups(user.role);
  const pathname = usePathname();
  const active = groups
    .flatMap((group) => group.items)
    .find(({ href }) => isActive(pathname, href));
  const tNav = useTranslations("Shell.nav");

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
              <ThemeIcon
                size={28}
                radius="sm"
                variant="light"
                visibleFrom="sm"
                aria-hidden
              >
                <IconTopologyStar3 size={18} />
              </ThemeIcon>
            </>
          }
          context={<JumpTo groups={groups} />}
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
        <nav aria-label={t("navigation")}>
          <Suspense fallback={null}>
            <Navigation groups={groups} onNavigate={close} />
          </Suspense>
        </nav>
        <Box mt="lg">
          <Account
            withinPortal={false}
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
    </AppShell>
  );
}
