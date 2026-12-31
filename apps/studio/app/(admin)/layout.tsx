import type { ReactNode } from "react";

import { AuthGate } from "@/app/_components/auth/auth-gate";
import { Shell } from "@/app/(workspace)/_components/shell";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <Shell surface="admin">{children}</Shell>
    </AuthGate>
  );
}
