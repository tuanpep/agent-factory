"use client";

import { IconRobot, IconSparkles } from "@tabler/icons-react";
import {
  WorkspaceShell,
  type NavigationItem,
} from "@xone/ui/components/workspace-shell";
import type { ReactNode } from "react";

const navigation: NavigationItem[] = [
  { href: "/", label: "agent", icon: IconRobot },
];

export function Shell({
  children,
  settings,
}: {
  children: ReactNode;
  settings: ReactNode;
}) {
  return (
    <WorkspaceShell
      navigation={navigation}
      logo={IconSparkles}
      settings={settings}
    >
      {children}
    </WorkspaceShell>
  );
}
