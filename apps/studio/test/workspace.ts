import type { Workspace } from "@xone/contracts/workspace";

/** The same account holding one role in its only workspace. */
export function inWorkspace<T extends object>(
  user: T,
  role: Workspace.Role,
  workspacesEnforced = true,
): T {
  return {
    ...user,
    workspacesEnforced,
    workspaces: [
      {
        id: "wsp_01900000-0000-7000-8000-000000000001",
        slug: "finance",
        name: "Finance",
        role,
      },
    ],
  };
}

export const VIEWER_HINT =
  "You are a viewer in this workspace. Ask a workspace admin for the builder role to make changes.";

export const MEMBER = {
  id: "usr_01900000-0000-7000-8000-000000000002",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as const;
