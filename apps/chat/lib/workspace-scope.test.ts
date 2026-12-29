import { Workspace } from "@xone/contracts/workspace";
import { expect, it } from "vitest";

import { mayBuild } from "./workspace-scope";

const member = (role: Workspace.Role, workspacesEnforced = true) =>
  Workspace.Me.parse({
    id: "usr_01900000-0000-7000-8000-000000000002",
    email: "alice@example.test",
    name: "Alice",
    role: "contributor",
    installRole: "contributor",
    disabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    workspacesEnforced,
    workspaces: [
      {
        id: "wsp_01900000-0000-7000-8000-000000000001",
        slug: "finance",
        name: "Finance",
        role,
      },
    ],
  });

it("withholds building from a viewer only while isolation is on", () => {
  expect(mayBuild(member("viewer"))).toBe(false);
  expect(mayBuild(member("builder"))).toBe(true);
  expect(mayBuild(member("viewer", false))).toBe(true);
});
