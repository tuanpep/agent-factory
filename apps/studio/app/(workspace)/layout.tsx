import type { ReactNode } from "react";

import { AuthGate } from "@/app/_components/auth/auth-gate";
import { Shell } from "./_components/shell";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <Shell>{children}</Shell>
    </AuthGate>
  );
}
