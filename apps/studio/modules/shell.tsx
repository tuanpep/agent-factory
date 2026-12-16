"use client";

import {
  IconBooks,
  IconRobot,
  IconShieldLock,
  IconTool,
} from "@tabler/icons-react";
import {
  WorkspaceShell,
  type NavigationItem,
} from "@xone/ui/components/workspace-shell";
import type { ReactNode } from "react";

const navigation: NavigationItem[] = [
  { href: "/agents", label: "agents", icon: IconRobot },
  { href: "/toolboxes", label: "toolboxes", icon: IconTool },
  { href: "/catalog", label: "catalog", icon: IconBooks },
  { href: "/registry", label: "registry", icon: IconBooks },
  { href: "/ceiling", label: "ceiling", icon: IconShieldLock },
];

export function Shell({
  children,
  settings,
}: {
  children: ReactNode;
  settings: ReactNode;
}) {
  return (
    <WorkspaceShell navigation={navigation} logo={IconTool} settings={settings}>
      {children}
    </WorkspaceShell>
  );
}
