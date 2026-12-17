import type { Auth } from "@xone/contracts/auth";
import {
  IconBooks,
  IconCpu,
  IconDatabase,
  IconFileDownload,
  IconHome,
  IconKey,
  IconListCheck,
  IconRobot,
  IconShieldLock,
  IconTool,
  IconUsers,
  type Icon,
} from "@tabler/icons-react";

/** `label` is a key under `Shell.nav` in the app's messages. */
export type NavigationItem = { href: string; label: string; icon: Icon };

/** `labelKey` is a key under `Shell.groups`; the overview group has no visible heading. */
export type NavigationGroup = {
  key: "overview" | "build" | "govern" | "account";
  labelKey?: string;
  items: NavigationItem[];
};

export function navigationGroups(role: Auth.User["role"]): NavigationGroup[] {
  const govern: NavigationItem[] = [
    { href: "/ceiling", label: "ceiling", icon: IconShieldLock },
  ];
  if (role === "admin") {
    govern.push(
      { href: "/providers", label: "providers", icon: IconCpu },
      { href: "/reviews", label: "reviews", icon: IconListCheck },
      { href: "/users", label: "users", icon: IconUsers },
      { href: "/audit", label: "audit", icon: IconFileDownload },
    );
  }
  return [
    {
      key: "overview",
      items: [{ href: "/", label: "overview", icon: IconHome }],
    },
    {
      key: "build",
      labelKey: "build",
      items: [
        { href: "/agents", label: "agents", icon: IconRobot },
        { href: "/toolboxes", label: "toolboxes", icon: IconTool },
        { href: "/registry", label: "registry", icon: IconDatabase },
        { href: "/catalog", label: "catalog", icon: IconBooks },
      ],
    },
    { key: "govern", labelKey: "govern", items: govern },
    {
      key: "account",
      labelKey: "account",
      items: [{ href: "/secrets", label: "secrets", icon: IconKey }],
    },
  ];
}
