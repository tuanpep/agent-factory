import type { Auth } from "@xone/contracts/auth";
import {
  IconBooks,
  IconChartBar,
  IconClipboardCheck,
  IconFileSearch,
  IconGauge,
  IconHome,
  IconLibrary,
  IconPlugConnected,
  IconRobot,
  IconSettings,
  IconTools,
  IconUsers,
  type Icon,
} from "@tabler/icons-react";

import { AREAS, type AreaKey } from "@/app/_lib/areas";

/** `label` is a key under `Shell.nav` in the app's messages. */
export type NavigationItem = {
  href: string;
  label: string;
  icon: Icon;
  /** The tabs this destination holds; its pages all keep it active. */
  area?: AreaKey;
};

export type NavigationGroupKey = "overview" | "build" | "operate" | "govern";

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
      { href: "/toolboxes", label: "tools", icon: IconTools, area: "tools" },
      { href: "/registry", label: "library", icon: IconLibrary },
      { href: "/knowledge", label: "knowledge", icon: IconBooks },
    ],
  },
  {
    key: "operate",
    labelKey: "operate",
    items: [
      { href: "/audit/runs", label: "runs", icon: IconFileSearch },
      {
        href: "/reviews",
        label: "reviews",
        icon: IconClipboardCheck,
        adminOnly: true,
      },
      { href: "/usage", label: "usage", icon: IconChartBar },
    ],
  },
  {
    key: "govern",
    labelKey: "govern",
    items: [
      { href: "/users", label: "users", icon: IconUsers, adminOnly: true },
      {
        href: "/providers",
        label: "models",
        icon: IconPlugConnected,
        area: "models",
        adminOnly: true,
      },
      { href: "/ceiling", label: "limits", icon: IconGauge, area: "limits" },
      {
        href: "/settings",
        label: "settings",
        icon: IconSettings,
        area: "settings",
        adminOnly: true,
      },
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
      .map(({ href, label, icon, area }) => ({ href, label, icon, area })),
  }));
}

/**
 * The destination a path belongs to: the one with the longest matching route, so `/audit/runs` is Runs while the rest
 * of `/audit` is Settings. Account pages belong to none.
 */
export function activeItem(
  pathname: string,
  items: readonly NavigationItem[],
): NavigationItem | undefined {
  const matches = items.flatMap((item) => {
    const routes = item.area
      ? AREAS[item.area].map((tab) => tab.href)
      : [item.href];
    return routes
      .filter(
        (route) =>
          pathname === route ||
          (route !== "/" && pathname.startsWith(`${route}/`)),
      )
      .map((route) => ({ item, length: route.length }));
  });
  return matches.toSorted((a, b) => b.length - a.length)[0]?.item;
}
