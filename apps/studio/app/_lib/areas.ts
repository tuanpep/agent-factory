import type { Auth } from "@xone/contracts/auth";

/** `label` is a key under `Shell.tabs` in the app's messages. */
export type AreaTab = { href: string; label: string; adminOnly?: boolean };

/** Destinations that share one sidebar entry, or the account menu, as tabs over their own routes. */
export const AREAS = {
  tools: [
    { href: "/toolboxes", label: "toolboxes" },
    { href: "/marketplace", label: "marketplace" },
    { href: "/catalog", label: "catalog" },
  ],
  models: [
    { href: "/admin/providers", label: "providers", adminOnly: true },
    {
      href: "/admin/providers/profiles",
      label: "modelProfiles",
      adminOnly: true,
    },
  ],
  limits: [
    { href: "/admin/ceiling", label: "ceiling", adminOnly: true },
    { href: "/admin/ceiling/guardrails", label: "guardrails", adminOnly: true },
  ],
  settings: [{ href: "/admin/settings", label: "sso", adminOnly: true }],
  audit: [
    { href: "/admin/audit", label: "toolCalls", adminOnly: true },
    { href: "/admin/audit/auth", label: "signIns", adminOnly: true },
    { href: "/admin/audit/config", label: "configuration", adminOnly: true },
    { href: "/admin/audit/stream", label: "allRecords", adminOnly: true },
  ],
  account: [
    { href: "/security", label: "security" },
    { href: "/secrets", label: "secrets" },
    { href: "/connections", label: "connections" },
    { href: "/sessions", label: "sessions" },
    { href: "/tokens", label: "tokens" },
  ],
} satisfies Record<string, AreaTab[]>;

export type AreaKey = keyof typeof AREAS;

export function areaTabs(area: AreaKey, role: Auth.User["role"]): AreaTab[] {
  const tabs: AreaTab[] = AREAS[area];
  return tabs.filter((tab) => role === "admin" || !tab.adminOnly);
}
