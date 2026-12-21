import { Audit } from "@xone/contracts/audit";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { ConfigAuditPage } from "./config-audit-page";

const navigation = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
}));

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    audit: {
      config: (...args: unknown[]) => mocks.config(...args),
    },
  },
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000003";
const STAMP = "2026-01-01T00:00:00.000Z";
const TO = "2026-01-02T00:00:00.000Z";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const contributor = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function record(
  overrides: Partial<Audit.ConfigRecord> = {},
): Audit.ConfigRecord {
  return Audit.ConfigRecord.parse({
    seq: 1,
    time: STAMP,
    type: "config.agent.updated",
    actor: ADMIN_ID,
    target: AGENT_ID,
    version: 7,
    hash: "a".repeat(64),
    ...overrides,
  });
}

function configExport(
  overrides: Partial<Audit.ConfigExport> = {},
): Audit.ConfigExport {
  return Audit.ConfigExport.parse({
    generatedAt: STAMP,
    items: [record()],
    truncated: false,
    ...overrides,
  });
}

function renderPage(
  user: typeof admin | typeof contributor,
  ui = <ConfigAuditPage />,
) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>{ui}</AuthProvider>,
  );
}

beforeEach(() => {
  navigation.search = "";
  navigation.replace.mockReset().mockImplementation((url: string) => {
    navigation.search = url.includes("?")
      ? url.slice(url.indexOf("?") + 1)
      : "";
  });
  navigation.push.mockReset();
  mocks.config.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: undefined,
  });
});

describe("ConfigAuditPage", () => {
  it("reads validated filters from the URL and generates with the parsed query", async () => {
    navigation.search = new URLSearchParams({
      actor: ADMIN_ID,
      target: AGENT_ID,
      type: "config.agent.updated",
      from: STAMP,
      to: TO,
      limit: "50",
      unknown: "ignored",
    }).toString();
    mocks.config.mockResolvedValue(configExport());

    renderPage(admin);

    expect(screen.getByLabelText("Actor user ID")).toHaveValue(ADMIN_ID);
    expect(screen.getByLabelText("Target")).toHaveValue(AGENT_ID);
    expect(screen.getByLabelText("From (ISO time)")).toHaveValue(STAMP);
    expect(screen.getByLabelText("To (ISO time)")).toHaveValue(TO);
    expect(screen.getByLabelText("Limit (1–10000)")).toHaveValue("50");

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        `/audit/config?${new URLSearchParams({
          actor: ADMIN_ID,
          target: AGENT_ID,
          type: "config.agent.updated",
          from: STAMP,
          to: TO,
          limit: "50",
        }).toString()}`,
      ),
    );
    expect(navigation.replace).not.toHaveBeenCalledWith(
      expect.stringContaining("unknown"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    await waitFor(() =>
      expect(mocks.config).toHaveBeenCalledWith({
        actor: ADMIN_ID,
        target: AGENT_ID,
        type: "config.agent.updated",
        from: STAMP,
        to: TO,
        limit: 50,
      }),
    );
  });

  it("blocks invalid filters and shows the issue summary", async () => {
    renderPage(admin);

    fireEvent.change(screen.getByLabelText("Limit (1–10000)"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByRole("link", { name: "Limit" }),
    ).toBeInTheDocument();
    expect(mocks.config).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Limit (1–10000)"), {
      target: { value: "20" },
    });
    expect(screen.queryByRole("link", { name: "Limit" })).toBeNull();

    mocks.config.mockResolvedValue(configExport());
    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    await waitFor(() =>
      expect(mocks.config).toHaveBeenCalledWith({ limit: 20 }),
    );
  });

  it("shows an error when generation fails", async () => {
    mocks.config.mockRejectedValue(new Error("Audit offline"));
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByText(
        "Could not generate the configuration audit export",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Audit offline")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download JSON" })).toBeNull();
  });

  it("renders summary, truncated warning, event table and downloads JSON", async () => {
    mocks.config.mockResolvedValue(
      configExport({
        items: [
          record({
            type: "config.trigger.secret_rotated",
            version: null,
            hash: null,
          }),
        ],
        truncated: true,
      }),
    );
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:config-audit-export";
    });
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });
    let clicked: { href: string; download: string } | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked = { href: this.href, download: this.download };
    });

    renderPage(admin);
    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(await screen.findByText("1 change")).toBeInTheDocument();
    expect(screen.getByText(`Generated ${STAMP}`)).toBeInTheDocument();
    expect(
      screen.getByText(
        "The export reached its limit; older changes are omitted.",
      ),
    ).toBeInTheDocument();

    const table = await screen.findByRole("table", {
      name: "Configuration audit events",
    });
    expect(
      within(table).getByText("Webhook secret rotated"),
    ).toBeInTheDocument();
    expect(within(table).getByText(ADMIN_ID)).toBeInTheDocument();
    expect(within(table).getByText(AGENT_ID)).toBeInTheDocument();
    expect(within(table).getAllByText("—")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = blobs[0];
    expect(blob).toBeInstanceOf(Blob);
    if (!blob) throw new Error("missing exported blob");
    expect(blob.type).toBe("application/json");
    expect(clicked).toEqual({
      href: "blob:config-audit-export",
      download: "config-audit-2026-01-01T00-00-00-000Z.json",
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:config-audit-export");
    const text = await blob.text();
    expect(text).toContain("config.trigger.secret_rotated");
  });

  it("shows an empty state when no changes match", async () => {
    mocks.config.mockResolvedValue(
      configExport({ items: [], truncated: false }),
    );
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByText("No configuration changes recorded"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled();
  });

  it("switches between the other audit tabs", () => {
    renderPage(admin);
    fireEvent.click(screen.getByRole("tab", { name: "Runs", exact: true }));
    expect(navigation.push).toHaveBeenCalledWith("/audit/runs");
    fireEvent.click(screen.getByRole("tab", { name: "Auth events" }));
    expect(navigation.push).toHaveBeenCalledWith("/audit/auth");
    fireEvent.click(screen.getByRole("tab", { name: "Toolbox calls" }));
    expect(navigation.push).toHaveBeenCalledWith("/audit");
  });

  it("refuses contributors with the AdminOnly message and no request", () => {
    renderPage(
      contributor,
      <AdminOnly>
        <ConfigAuditPage />
      </AdminOnly>,
    );

    expect(screen.getByText("Admin role required")).toBeInTheDocument();
    expect(
      screen.getByText("This page is limited to administrators."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Configuration audit" }),
    ).toBeNull();
    expect(mocks.config).not.toHaveBeenCalled();
  });

  it("renders Vietnamese copy in the vi locale", () => {
    render(<ConfigAuditPage />, { locale: "vi" });
    expect(
      screen.getByRole("heading", { name: "Kiểm toán cấu hình" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tạo bản xuất" }),
    ).toBeInTheDocument();
  });
});
