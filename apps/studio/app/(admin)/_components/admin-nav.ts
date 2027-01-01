import {
  IconAddressBook,
  IconArchive,
  IconGauge,
  IconKey,
  IconShieldCheck,
  IconPlugConnected,
  IconReportMoney,
  IconRobot,
  IconSettings,
  IconShield,
  IconUserCog,
  IconUsers,
  IconUsersGroup,
  IconClipboardCheck,
  IconChartBar,
  IconListDetails,
} from "@tabler/icons-react";

import type { NavigationGroup } from "@/app/(workspace)/_components/shell-nav";
import { mayUseAdmin } from "@/app/_lib/admin-access";
import type { Workspace } from "@xone/contracts/workspace";

type NavUser = Pick<Workspace.Me, "role"> &
  Partial<Pick<Workspace.Me, "approver" | "workspaces" | "workspacesEnforced">>;

const APPROVALS = {
  href: "/admin/approvals",
  label: "approvals",
  icon: IconClipboardCheck,
};

/** Admin menu. Install admins see company controls; workspace admins see only what they manage. */
export function adminNavigation(user: NavUser): NavigationGroup[] {
  if (!mayUseAdmin(user)) return [];
  if (user.role !== "admin") {
    const workspaceAdmin =
      user.workspacesEnforced &&
      (user.workspaces ?? []).some((item) => item.role === "admin");
    return [
      ...(user.approver
        ? [
            {
              key: "approvals" as const,
              labelKey: "approvals",
              items: [APPROVALS],
            },
          ]
        : []),
      ...(workspaceAdmin
        ? [
            {
              key: "people" as const,
              labelKey: "people",
              items: [
                { href: "/admin/members", label: "members", icon: IconUserCog },
                { href: "/admin/teams", label: "teams", icon: IconUsersGroup },
                {
                  href: "/admin/workspace-secrets",
                  label: "workspaceSecrets",
                  icon: IconKey,
                },
              ],
            },
          ]
        : []),
    ];
  }
  const workspaceAdmin =
    user.workspacesEnforced &&
    (user.workspaces ?? []).some((item) => item.role === "admin");
  return [
    {
      key: "approvals",
      labelKey: "approvals",
      items: [APPROVALS],
    },
    {
      key: "people",
      labelKey: "people",
      items: [
        { href: "/admin/users", label: "users", icon: IconUsers },
        { href: "/admin/directory", label: "directory", icon: IconAddressBook },
        ...(workspaceAdmin
          ? [
              { href: "/admin/members", label: "members", icon: IconUserCog },
              { href: "/admin/teams", label: "teams", icon: IconUsersGroup },
              {
                href: "/admin/workspace-secrets",
                label: "workspaceSecrets",
                icon: IconKey,
              },
            ]
          : []),
      ],
    },
    {
      key: "models",
      labelKey: "models",
      items: [
        {
          href: "/admin/providers",
          label: "models",
          icon: IconPlugConnected,
          area: "models",
        },
      ],
    },
    {
      key: "policies",
      labelKey: "policies",
      items: [
        {
          href: "/admin/agents",
          label: "agents",
          icon: IconRobot,
        },
        {
          href: "/admin/ceiling",
          label: "limits",
          icon: IconGauge,
          area: "limits",
        },
        {
          href: "/admin/tiers",
          label: "tiers",
          icon: IconShieldCheck,
        },
        {
          href: "/admin/retention",
          label: "retention",
          icon: IconArchive,
        },
        {
          href: "/admin/spend",
          label: "spend",
          icon: IconReportMoney,
        },
        {
          href: "/admin/portfolio",
          label: "portfolio",
          icon: IconChartBar,
        },
        {
          href: "/admin/external-agents",
          label: "inventory",
          icon: IconListDetails,
        },
      ],
    },
    {
      key: "settings",
      labelKey: "settings",
      items: [
        {
          href: "/admin/settings",
          label: "settings",
          icon: IconSettings,
          area: "settings",
        },
      ],
    },
    {
      key: "audit",
      labelKey: "audit",
      items: [
        {
          href: "/admin/audit",
          label: "audit",
          icon: IconShield,
          area: "audit",
        },
      ],
    },
  ];
}
