import type { Auth } from "@xone/contracts/auth";
import {
  IconApps,
  IconBooks,
  IconChartBar,
  IconClipboardCheck,
  IconDevices,
  IconFileSearch,
  IconGauge,
  IconKey,
  IconHome,
  IconLibrary,
  IconLink,
  IconPlugConnected,
  IconRobot,
  IconSettings,
  IconShieldCheck,
  IconShieldLock,
  IconTools,
  IconUsers,
  type Icon,
} from "@tabler/icons-react";

/** `label` is a key under `Shell.nav` in the app's messages. */
export type NavigationItem = { href: string; label: string; icon: Icon };

export type NavigationGroupKey =
  "overview" | "build" | "operate" | "govern" | "account";

/** `labelKey` is a key under `Shell.groups` in the app's messages. */
export type NavigationGroup = {
  key: NavigationGroupKey;
  labelKey: string;
  items: NavigationItem[];
};

type NavigationEntry = NavigationItem & { adminOnly?: boolean };

const NAVIGATION: {
  key: NavigationGroupKey;
  labelKey: string;
  items: NavigationEntry[];
}[] = [
  {
    key: "overview",
    labelKey: "overview",
    items: [{ href: "/", label: "overview", icon: IconHome }],
  },
  {
    key: "build",
    labelKey: "build",
    items: [
      { href: "/agents", label: "agents", icon: IconRobot },
      { href: "/toolboxes", label: "toolboxes", icon: IconTools },
      { href: "/catalog", label: "catalog", icon: IconApps },
      { href: "/registry", label: "registry", icon: IconLibrary },
      { href: "/knowledge", label: "knowledge", icon: IconBooks },
    ],
  },
  {
    key: "operate",
    labelKey: "operate",
    items: [
      {
        href: "/audit/runs",
        label: "audit",
        icon: IconFileSearch,
        adminOnly: true,
      },
      { href: "/usage", label: "usage", icon: IconChartBar },
      {
        href: "/reviews",
        label: "reviews",
        icon: IconClipboardCheck,
        adminOnly: true,
      },
    ],
  },
  {
    key: "govern",
    labelKey: "govern",
    items: [
      {
        href: "/providers",
        label: "providers",
        icon: IconPlugConnected,
        adminOnly: true,
      },
      { href: "/ceiling", label: "ceiling", icon: IconGauge },
      { href: "/users", label: "users", icon: IconUsers, adminOnly: true },
      {
        href: "/settings",
        label: "settings",
        icon: IconSettings,
        adminOnly: true,
      },
    ],
  },
  {
    key: "account",
    labelKey: "account",
    items: [
      { href: "/security", label: "security", icon: IconShieldCheck },
      { href: "/secrets", label: "secrets", icon: IconKey },
      { href: "/connections", label: "connections", icon: IconLink },
      { href: "/sessions", label: "sessions", icon: IconDevices },
      { href: "/tokens", label: "tokens", icon: IconShieldLock },
    ],
  },
];

/** Grouped navigation for the signed-in shell; admin-only items are omitted for contributors. */
export function navigationGroups(role: Auth.User["role"]): NavigationGroup[] {
  const admin = role === "admin";
  return NAVIGATION.map((group) => ({
    key: group.key,
    labelKey: group.labelKey,
    items: group.items
      .filter((item) => admin || !item.adminOnly)
      .map(({ href, label, icon }) => ({ href, label, icon })),
  }));
}
