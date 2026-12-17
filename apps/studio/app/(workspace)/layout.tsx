import type { ReactNode } from "react";

import { AuthGate } from "@/modules/auth/auth-gate";
import { Shell } from "@/modules/shell";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <Shell>{children}</Shell>
    </AuthGate>
  );
}
