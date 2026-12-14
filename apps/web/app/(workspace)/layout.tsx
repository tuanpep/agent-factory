import { Suspense, type ReactNode } from "react";

import { getAppearance } from "@/lib/appearance/request";
import { SettingsPanel } from "@/modules/personal-settings/components/settings-panel";
import { WorkspaceShell } from "@/modules/ui/components/workspace-shell";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <WorkspaceShell
      settings={
        <Suspense>
          <Settings />
        </Suspense>
      }
    >
      {children}
    </WorkspaceShell>
  );
}

async function Settings() {
  return <SettingsPanel {...await getAppearance()} />;
}
