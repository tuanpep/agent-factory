import { Suspense } from "react";

import { getAppearance } from "../appearance/request";
import { SettingsPanel } from "./settings-panel";

/** The settings dialog body with the appearance saved in cookies. */
export function AppSettings() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  return <SettingsPanel {...await getAppearance()} />;
}
