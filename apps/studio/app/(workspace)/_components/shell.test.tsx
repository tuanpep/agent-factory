import { MantineProvider } from "@mantine/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { cssVariablesResolver, theme } from "@xone/ui/theme/theme";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { Shell } from "./shell";

const mocks = vi.hoisted(() => ({
  pathname: "/",
  logout: vi.fn(),
  replace: vi.fn(),
  password: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: {
      password: (...args: unknown[]) => mocks.password(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";

const contributor = {
  id: "usr_01900000-0000-7000-8000-000000000002",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const admin = {
  id: "usr_01900000-0000-7000-8000-000000000001",
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function shellTree(user: typeof contributor | typeof admin) {
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="light"
      env="test"
    >
      <AuthProvider value={{ user, logout: mocks.logout }}>
        <Shell>
          <div>Workspace content</div>
        </Shell>
      </AuthProvider>
    </MantineProvider>
  );
}

beforeEach(() => {
  mocks.pathname = "/";
  mocks.logout.mockReset().mockResolvedValue(undefined);
  mocks.replace.mockReset();
  mocks.password.mockReset();
  localStorage.clear();
  document.title = "";
});

it("renders grouped role-aware navigation for contributors", () => {
  render(shellTree(contributor));

  for (const group of ["Overview", "Build", "Govern", "Account"]) {
    expect(screen.getByRole("group", { name: group })).toBeInTheDocument();
  }
  expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
    "href",
    "/",
  );
  const build = screen.getByRole("group", { name: "Build" });
  for (const [name, href] of [
    ["Agents", "/agents"],
    ["Toolboxes", "/toolboxes"],
    ["Registry", "/registry"],
    ["Catalog", "/catalog"],
  ] as const) {
    expect(within(build).getByRole("link", { name })).toHaveAttribute(
      "href",
      href,
    );
  }
  expect(
    within(screen.getByRole("group", { name: "Account" })).getByRole("link", {
      name: "Secrets",
    }),
  ).toHaveAttribute("href", "/secrets");
  expect(screen.getByRole("link", { name: "Ceiling" })).toHaveAttribute(
    "href",
    "/ceiling",
  );
  for (const hidden of [
    "Platform settings",
    "Providers",
    "Reviews",
    "Users",
    "Audit",
  ]) {
    expect(screen.queryByRole("link", { name: hidden })).toBeNull();
  }
});

it("shows admin-only govern links to admins", () => {
  render(shellTree(admin));

  const govern = screen.getByRole("group", { name: "Govern" });
  for (const [name, href] of [
    ["Ceiling", "/ceiling"],
    ["Providers", "/providers"],
    ["Reviews", "/reviews"],
    ["Users", "/users"],
    ["Audit", "/audit"],
  ] as const) {
    expect(within(govern).getByRole("link", { name })).toHaveAttribute(
      "href",
      href,
    );
  }
  expect(screen.getByRole("link", { name: "Secrets" })).toBeInTheDocument();
});

it("marks the active route with aria-current", () => {
  mocks.pathname = "/agents";
  render(shellTree(contributor));

  expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute(
    "aria-current",
  );
});

it("collapses the rail, persists the choice and shows tooltips", async () => {
  const view = render(shellTree(contributor));

  fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
  expect(localStorage.getItem("console-nav-collapsed")).toBe("true");
  expect(
    screen.getByRole("button", { name: "Expand navigation" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Build")).toBeNull();
  const agentsLink = screen.getByRole("link", { name: "Agents" });
  expect(agentsLink).toHaveAttribute("aria-label", "Agents");

  fireEvent.mouseEnter(agentsLink);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveTextContent("Agents");

  view.unmount();
  render(shellTree(contributor));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Expand navigation" }),
    ).toBeInTheDocument(),
  );
  expect(localStorage.getItem("console-nav-collapsed")).toBe("true");
});

it("shows account details, settings and logout in the account popover", async () => {
  render(shellTree(contributor));

  const trigger = screen.getByRole("button", { name: "Account menu" });
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  const popover = await screen.findByRole("dialog");
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(popover).toBeVisible();
  expect(within(popover).getByText("Contributor")).toBeInTheDocument();
  expect(within(popover).getByText("alice@example.test")).toBeInTheDocument();
  fireEvent.click(within(popover).getByRole("button", { name: "Settings" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  expect(dialog).toBeInTheDocument();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Close settings" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
  const reopened = await screen.findByRole("dialog");
  fireEvent.click(within(reopened).getByRole("button", { name: "Log out" }));
  expect(mocks.logout).toHaveBeenCalledTimes(1);
});

it("changes the account password from the popover and routes to sign in", async () => {
  mocks.password.mockResolvedValue(contributor);
  render(shellTree(contributor));

  fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
  const popover = await screen.findByRole("dialog");
  fireEvent.click(
    within(popover).getByRole("button", { name: "Change password" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Change password",
  });
  const current = within(dialog).getByLabelText(/^Current password/);
  const next = within(dialog).getByLabelText(/^New password/);

  fireEvent.change(current, { target: { value: "old-password" } });
  fireEvent.change(next, { target: { value: "short" } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Change password" }),
  );
  await waitFor(() => expect(next).toHaveAttribute("data-invalid", "true"));
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Fix these issues",
  );
  await waitFor(() => expect(next).toHaveFocus());
  expect(mocks.password).not.toHaveBeenCalled();

  fireEvent.change(next, { target: { value: "new-password-123" } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Change password" }),
  );
  await waitFor(() =>
    expect(mocks.password).toHaveBeenCalledWith({
      currentPassword: "old-password",
      newPassword: "new-password-123",
    }),
  );
  await waitFor(() =>
    expect(mocks.replace).toHaveBeenCalledWith("/login?passwordChanged=1"),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Change password" }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.queryByDisplayValue("new-password-123")).toBeNull();
  expect(screen.queryByText("new-password-123")).toBeNull();
});

it("keeps the password dialog open on a wrong current password without redirecting", async () => {
  mocks.password.mockRejectedValueOnce(
    Object.assign(new Error("Current password is incorrect"), { status: 401 }),
  );
  render(shellTree(contributor));

  fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
  const popover = await screen.findByRole("dialog");
  fireEvent.click(
    within(popover).getByRole("button", { name: "Change password" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Change password",
  });
  fireEvent.change(within(dialog).getByLabelText(/^Current password/), {
    target: { value: "wrong-password" },
  });
  fireEvent.change(within(dialog).getByLabelText(/^New password/), {
    target: { value: "new-password-123" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Change password" }),
  );

  expect(
    await within(dialog).findByText("Current password is incorrect"),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Could not change password",
  );
  expect(
    screen.getByRole("dialog", { name: "Change password" }),
  ).toBeInTheDocument();
  expect(mocks.replace).not.toHaveBeenCalled();
});

it("focuses main content and announces the page title after a route change", async () => {
  document.title = "Studio";
  const view = render(shellTree(contributor));
  const main = document.getElementById("main-content");
  expect(main).not.toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("");
  expect(document.activeElement).not.toBe(main);

  mocks.pathname = "/agents";
  document.title = "Agents";
  view.rerender(shellTree(contributor));

  await waitFor(() => expect(document.activeElement).toBe(main));
  expect(screen.getByRole("status")).toHaveTextContent("Agents");
  expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

it("opens the mobile navigation drawer and closes it with Escape", async () => {
  render(shellTree(contributor));

  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  const drawer = await screen.findByRole("dialog");
  expect(within(drawer).getByRole("link", { name: "Agents" })).toHaveAttribute(
    "href",
    "/agents",
  );
  expect(
    within(drawer).getByRole("link", { name: "Overview" }),
  ).toHaveAttribute("aria-current", "page");

  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("closes the account popover with Escape from the trigger or menu", async () => {
  render(shellTree(contributor));

  const trigger = screen.getByRole("button", { name: "Account menu" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(await screen.findByRole("dialog")).toBeVisible();
  expect(trigger).toHaveAttribute("aria-expanded", "true");

  fireEvent.keyDown(trigger, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveFocus();

  fireEvent.click(trigger);
  const popover = await screen.findByRole("dialog");
  const settings = within(popover).getByRole("button", { name: "Settings" });
  settings.focus();
  fireEvent.keyDown(settings, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(trigger).toHaveFocus());
});
