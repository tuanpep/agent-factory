import type { Auth } from "@xone/contracts/auth";
import { IconHome, type Icon } from "@tabler/icons-react";

/** `label` is a key under `Shell.nav` in the app's messages. */
export type NavigationItem = { href: string; label: string; icon: Icon };

/** `labelKey` is a key under `Shell.groups`; the home group has no visible heading. */
export type NavigationGroup = {
  key: "home";
  labelKey?: string;
  items: NavigationItem[];
};

/** Foundation nav only — feature modules are not wired yet. */
export function navigationGroups(role: Auth.User["role"]): NavigationGroup[] {
  void role;
  return [
    {
      key: "home",
      items: [{ href: "/", label: "home", icon: IconHome }],
    },
  ];
}
