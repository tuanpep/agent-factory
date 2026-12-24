import { Audit } from "@xone/contracts/audit";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { AuthAuditPage } from "./auth-audit-page";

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
  auth: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    audit: {
      auth: (...args: unknown[]) => mocks.auth(...args),
    },
  },
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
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

function record(overrides: Partial<Audit.AuthRecord> = {}): Audit.AuthRecord {
  return Audit.AuthRecord.parse({
    seq: 1,
    time: STAMP,
    type: "token.created",
    actor: ADMIN_ID,
    subject: ALICE_ID,
    ip: "203.0.113.5",
    userAgent: "Firefox on Linux",
    outcome: "ok",
    reason: "CI pipeline",
    ...overrides,
  });
}

function authExport(
  overrides: Partial<Audit.AuthExport> = {},
): Audit.AuthExport {
  return Audit.AuthExport.parse({
    generatedAt: STAMP,
    items: [record()],
    truncated: false,
    ...overrides,
  });
}

function renderPage(
  user: typeof admin | typeof contributor,
  ui = <AuthAuditPage />,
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
  mocks.auth.mockReset();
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

describe("AuthAuditPage", () => {
  it("reads validated filters from the URL and generates with the parsed query", async () => {
    navigation.search = new URLSearchParams({
      user: ALICE_ID,
      type: "token.created",
      from: STAMP,
      to: TO,
      limit: "50",
      unknown: "ignored",
    }).toString();
    mocks.auth.mockResolvedValue(authExport());

    renderPage(admin);

    expect(screen.getByLabelText("User ID")).toHaveValue(ALICE_ID);
    expect(screen.getByLabelText("From (ISO time)")).toHaveValue(STAMP);
    expect(screen.getByLabelText("To (ISO time)")).toHaveValue(TO);
    expect(screen.getByLabelText("Limit (1–10000)")).toHaveValue("50");

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        `/audit/auth?${new URLSearchParams({
          user: ALICE_ID,
          type: "token.created",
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
      expect(mocks.auth).toHaveBeenCalledWith({
        user: ALICE_ID,
        type: "token.created",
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
    expect(mocks.auth).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Limit (1–10000)"), {
      target: { value: "20" },
    });
    expect(screen.queryByRole("link", { name: "Limit" })).toBeNull();

    mocks.auth.mockResolvedValue(authExport());
    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    await waitFor(() => expect(mocks.auth).toHaveBeenCalledWith({ limit: 20 }));
  });

  it("shows an error when generation fails", async () => {
    mocks.auth.mockRejectedValue(new Error("Audit offline"));
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByText("Could not generate the auth audit export"),
    ).toBeInTheDocument();
    expect(screen.getByText("Audit offline")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download JSON" })).toBeNull();
  });

  it("renders summary, truncated warning, event table and downloads JSON", async () => {
    mocks.auth.mockResolvedValue(
      authExport({
        items: [
          record({
            type: "auth.sign_in_failed",
            outcome: "error",
            reason: "bad password",
          }),
        ],
        truncated: true,
      }),
    );
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:auth-audit-export";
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

    expect(await screen.findByText("1 event")).toBeInTheDocument();
    expect(screen.getByText(`Generated ${STAMP}`)).toBeInTheDocument();
    expect(
      screen.getByText(
        "The export reached its limit; older events are omitted.",
      ),
    ).toBeInTheDocument();

    const table = await screen.findByRole("table", {
      name: "Auth audit events",
    });
    expect(within(table).getByText("Sign-in failed")).toBeInTheDocument();
    expect(within(table).getByText(ADMIN_ID)).toBeInTheDocument();
    expect(within(table).getByText(ALICE_ID)).toBeInTheDocument();
    expect(within(table).getByText("203.0.113.5")).toBeInTheDocument();
    expect(within(table).getByText("Firefox on Linux")).toBeInTheDocument();
    expect(within(table).getByText("Error")).toBeInTheDocument();
    expect(within(table).getByText("bad password")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = blobs[0];
    expect(blob).toBeInstanceOf(Blob);
    if (!blob) throw new Error("missing exported blob");
    expect(blob.type).toBe("application/json");
    expect(clicked).toEqual({
      href: "blob:auth-audit-export",
      download: "auth-audit-2026-01-01T00-00-00-000Z.json",
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:auth-audit-export");
    const text = await blob.text();
    expect(text).toContain("auth.sign_in_failed");
  });

  it("shows an empty state when no events match", async () => {
    mocks.auth.mockResolvedValue(authExport({ items: [], truncated: false }));
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByText("No auth events recorded"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled();
  });

  it("links to the other audit tabs under Settings", () => {
    renderPage(admin);
    for (const [name, href] of [
      ["Single sign-on", "/settings"],
      ["Tool calls", "/audit"],
      ["Configuration", "/audit/config"],
    ]) {
      expect(screen.getByRole("tab", { name })).toHaveAttribute("href", href);
    }
    expect(screen.getByRole("tab", { name: "Sign-ins" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("refuses contributors with the AdminOnly message and no request", () => {
    renderPage(
      contributor,
      <AdminOnly>
        <AuthAuditPage />
      </AdminOnly>,
    );

    expect(screen.getByText("Admin role required")).toBeInTheDocument();
    expect(
      screen.getByText("This page is limited to administrators."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Auth audit" })).toBeNull();
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it("renders Vietnamese copy in the vi locale", () => {
    render(<AuthAuditPage />, { locale: "vi" });
    expect(
      screen.getByRole("heading", { name: "Cài đặt" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tạo bản xuất" }),
    ).toBeInTheDocument();
  });
});
