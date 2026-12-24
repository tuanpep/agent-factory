import { MantineProvider } from "@mantine/core";
import {
  createEvent,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { cssVariablesResolver, theme } from "@xone/ui/theme/theme";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { Shell } from "./shell";

const mocks = vi.hoisted(() => ({
  pathname: "/",
  logout: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  specs: vi.fn(),
  agents: vi.fn(),
  toolboxes: vi.fn(),
  registry: vi.fn(),
  catalog: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));

vi.mock("@/app/_lib/client", () => ({
  onReauthRequired: () => () => undefined,
  client: {
    auth: {
      identities: () => Promise.resolve([]),
      ssoProviders: () => Promise.resolve([]),
    },
    agent: {
      specs: (...args: unknown[]) => mocks.specs(...args),
      list: () => mocks.agents(),
    },
    toolbox: { list: (...args: unknown[]) => mocks.toolboxes(...args) },
    registry: { list: (...args: unknown[]) => mocks.registry(...args) },
    catalog: { tools: (...args: unknown[]) => mocks.catalog(...args) },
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
  clearClientCache();
  mocks.pathname = "/";
  mocks.logout.mockReset().mockResolvedValue(undefined);
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.specs.mockReset().mockResolvedValue([]);
  mocks.agents.mockReset().mockResolvedValue([]);
  mocks.toolboxes.mockReset().mockResolvedValue([]);
  mocks.registry.mockReset().mockResolvedValue([]);
  mocks.catalog.mockReset().mockResolvedValue([]);
  localStorage.clear();
  document.title = "";
});

it("renders grouped role-aware navigation for contributors", () => {
  render(shellTree(contributor));

  for (const group of ["Overview", "Build", "Operate", "Admin"]) {
    expect(screen.getByRole("group", { name: group })).toBeInTheDocument();
  }
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute(
    "href",
    "/",
  );
  const build = screen.getByRole("group", { name: "Build" });
  for (const [name, href] of [
    ["Agents", "/agents"],
    ["Tools", "/toolboxes"],
    ["Library", "/registry"],
    ["Knowledge", "/knowledge"],
  ] as const) {
    expect(within(build).getByRole("link", { name })).toHaveAttribute(
      "href",
      href,
    );
  }
  expect(screen.getByRole("link", { name: "Runs" })).toHaveAttribute(
    "href",
    "/audit/runs",
  );
  expect(screen.getByRole("link", { name: "Limits" })).toHaveAttribute(
    "href",
    "/ceiling",
  );
  for (const hidden of [
    "Models",
    "Reviews",
    "People",
    "Settings",
    "Security",
    "Secrets",
  ]) {
    expect(screen.queryByRole("link", { name: hidden })).toBeNull();
  }
});

it("shows admin-only govern links to admins", () => {
  render(shellTree(admin));

  const govern = screen.getByRole("group", { name: "Admin" });
  const operate = screen.getByRole("group", { name: "Operate" });
  for (const [name, href] of [
    ["Limits", "/ceiling"],
    ["Models", "/providers"],
    ["People", "/users"],
    ["Settings", "/settings"],
  ] as const) {
    expect(within(govern).getByRole("link", { name })).toHaveAttribute(
      "href",
      href,
    );
  }
  expect(
    within(operate).getByRole("link", { name: "Reviews" }),
  ).toHaveAttribute("href", "/reviews");
});

it("marks the active route with aria-current", () => {
  mocks.pathname = "/agents";
  render(shellTree(contributor));

  expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute(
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

it("shows the account, account settings, preferences and logout in the popover", async () => {
  render(shellTree(contributor));

  const trigger = screen.getByRole("button", { name: /Account settings$/ });
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  const popover = await screen.findByRole("dialog");
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(popover).toBeVisible();
  expect(within(popover).getByText("Contributor")).toBeInTheDocument();
  expect(within(popover).getByText("alice@example.test")).toBeInTheDocument();
  const account = within(popover).getByRole("link", {
    name: "Account settings",
  });
  expect(account).toHaveAttribute("href", "/security");
  await waitFor(() => expect(account).toHaveFocus());
  const settings = within(popover).getByRole("button", {
    name: "Preferences",
  });
  fireEvent.click(settings);
  const dialog = await screen.findByRole("dialog", { name: "Preferences" });
  expect(dialog).toBeInTheDocument();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Close settings" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: /Account settings$/ }));
  const reopened = await screen.findByRole("dialog");
  fireEvent.click(within(reopened).getByRole("button", { name: "Log out" }));
  expect(mocks.logout).toHaveBeenCalledTimes(1);
});

it("opens the mobile navigation drawer with an accessible title", async () => {
  render(shellTree(contributor));

  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  const drawer = await screen.findByRole("dialog", { name: "Home" });
  expect(
    within(drawer).getByRole("button", { name: "Close navigation" }),
  ).toBeInTheDocument();
  expect(within(drawer).getByRole("link", { name: "Agents" })).toHaveAttribute(
    "href",
    "/agents",
  );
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

it("opens the quick switch from the header trigger, loads on demand and restores focus", async () => {
  render(shellTree(contributor));
  expect(mocks.agents).not.toHaveBeenCalled();
  expect(mocks.toolboxes).not.toHaveBeenCalled();
  expect(mocks.registry).not.toHaveBeenCalled();
  expect(mocks.catalog).not.toHaveBeenCalled();
  const trigger = screen.getByRole("button", {
    name: "Search or jump to",
  });
  expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  expect(trigger).toHaveAttribute("aria-expanded", "false");

  trigger.focus();
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  const dialog = await screen.findByRole("dialog", { name: "Quick switch" });
  const input = within(dialog).getByRole("combobox");
  await waitFor(() => expect(input).toHaveFocus());
  await waitFor(() => expect(mocks.agents).toHaveBeenCalledTimes(1));
  expect(mocks.specs).not.toHaveBeenCalled();
  expect(mocks.toolboxes).toHaveBeenCalledTimes(1);
  expect(mocks.registry).toHaveBeenCalledTimes(1);
  expect(mocks.catalog).toHaveBeenCalledTimes(1);

  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Quick switch" })).toBeNull(),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(trigger).toHaveAttribute("aria-expanded", "false");
});

it("opens and toggles the quick switch with Ctrl/Cmd+K and prevents default", async () => {
  render(shellTree(contributor));
  expect(mocks.agents).not.toHaveBeenCalled();

  const openEvent = createEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent(window, openEvent);
  expect(openEvent.defaultPrevented).toBe(true);
  await screen.findByRole("dialog", { name: "Quick switch" });
  await waitFor(() => expect(mocks.agents).toHaveBeenCalledTimes(1));
  expect(mocks.specs).not.toHaveBeenCalled();

  fireEvent.keyDown(window, { key: "K", ctrlKey: true });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Quick switch" })).toBeNull(),
  );

  const metaEvent = createEvent.keyDown(window, { key: "k", metaKey: true });
  fireEvent(window, metaEvent);
  expect(metaEvent.defaultPrevented).toBe(true);
  await screen.findByRole("dialog", { name: "Quick switch" });
});

it("shows the labelled quick switch button on a desktop screen", async () => {
  const matchMedia = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  try {
    render(shellTree(contributor));
    const trigger = screen.getByRole("button", { name: "Search or jump to" });
    expect(trigger).toHaveTextContent("Ctrl K");
    fireEvent.click(trigger);
    await screen.findByRole("dialog", { name: "Quick switch" });
  } finally {
    matchMedia.mockRestore();
  }
});

it("opens settings with the result of connecting a sign-in method and clears the address", async () => {
  window.history.replaceState(null, "", "/agents?tab=runs&ssoLinked=1#top");
  render(shellTree(contributor));

  expect(
    await screen.findByText("Sign-in method connected."),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    ).toBe("/agents?tab=runs#top"),
  );
  window.history.replaceState(null, "", "/");
});

it("drops an unknown result without showing anything", async () => {
  window.history.replaceState(null, "", "/?ssoError=%3Cb%3Eowned%3C%2Fb%3E");
  render(shellTree(contributor));

  await waitFor(() => expect(window.location.search).toBe(""));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText(/owned/)).toBeNull();
});
