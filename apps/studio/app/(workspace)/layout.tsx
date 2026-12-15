import { AppSettings } from "@xone/ui/components/app-settings";
import type { ReactNode } from "react";

import { Shell } from "@/modules/shell";

export default function Layout({ children }: { children: ReactNode }) {
  return <Shell settings={<AppSettings />}>{children}</Shell>;
}
