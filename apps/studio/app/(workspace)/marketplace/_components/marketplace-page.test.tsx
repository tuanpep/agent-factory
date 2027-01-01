import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AuthProvider } from "@/app/_components/auth/auth-context";
import { inWorkspace, MEMBER } from "@/test/workspace";
import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { MarketplacePage } from "./marketplace-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    marketplace: {
      list: (...args: unknown[]) => mocks.list(...args),
      add: (...args: unknown[]) => mocks.add(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset().mockResolvedValue([
    {
      id: "github",
      name: "github",
      title: "GitHub",
      description: "Read repositories.",
      category: "developer",
      sourceKind: "api",
      hosts: ["api.github.com"],
      auth: [
        {
          id: "github_token",
          type: "bearer",
          hosts: ["api.github.com"],
          scheme: "https",
        },
      ],
    },
  ]);
  mocks.add.mockReset();
});

afterEach(() => clearClientCache());

function renderPage() {
  return render(
    <AuthProvider
      value={{
        user: {
          id: "usr_01900000-0000-7000-8000-000000000001",
          name: "Admin",
          email: "admin@example.test",
          role: "admin",
          disabled: false,
          createdAt: STAMP,
          updatedAt: STAMP,
        },
        logout: vi.fn(),
      }}
    >
      <MarketplacePage />
    </AuthProvider>,
  );
}

it("lists curated connectors and adds one as a toolbox draft", async () => {
  mocks.add.mockResolvedValue({
    created: true,
    toolbox: {
      id: "tbx_01900000-0000-7000-8000-000000000009",
      spec: {
        name: "github",
        prefix: "github",
        auth: [{ id: "github_token" }],
      },
      draftVersion: 1,
      draftHash: "a".repeat(64),
      publishedVersion: null,
      publishedHash: null,
      publishedAt: null,
      lastTest: null,
      ownerID: "usr_01900000-0000-7000-8000-000000000001",
      ownerName: "Admin",
      reviewState: null,
      review: null,
      createdAt: STAMP,
      updatedAt: STAMP,
    },
  });
  renderPage();
  expect(await screen.findByText("GitHub")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(mocks.add).toHaveBeenCalledWith("github"));
  expect(await screen.findByText("Toolbox draft ready.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open toolbox" })).toHaveAttribute(
    "href",
    "/toolboxes/tbx_01900000-0000-7000-8000-000000000009",
  );
});

it("lets a workspace viewer browse connectors without adding them", async () => {
  render(
    <AuthProvider
      value={{ user: inWorkspace(MEMBER, "viewer"), logout: vi.fn() }}
    >
      <MarketplacePage />
    </AuthProvider>,
  );
  expect(await screen.findByText("GitHub")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Custom connection" })).toBeNull();
});
