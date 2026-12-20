import { Audit } from "@xone/contracts/audit";
import { Run } from "@xone/contracts/run";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { AuditPage } from "./audit-page";

const navigation = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ replace: navigation.replace }),
}));

const mocks = vi.hoisted(() => ({
  toolboxCalls: vi.fn(),
  runGet: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    audit: {
      toolboxCalls: (...args: unknown[]) => mocks.toolboxCalls(...args),
    },
    run: {
      get: (...args: unknown[]) => mocks.runGet(...args),
    },
  },
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const STAMP = "2026-01-01T00:00:00.000Z";
const HASH = "a".repeat(64);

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

function call(overrides: Partial<Audit.Call> = {}): Audit.Call {
  return Audit.Call.parse({
    runID: "run_1",
    seq: 1,
    time: STAMP,
    callID: "call_1",
    tool: "orders_get",
    toolboxID: TOOLBOX_ID,
    toolboxVersion: 2,
    definitionHash: HASH,
    targets: ["api.example.com", "***"],
    approval: "allowed",
    outcome: "ok",
    durationMs: 12,
    ...overrides,
  });
}

function auditExport(overrides: Partial<Audit.Export> = {}): Audit.Export {
  return Audit.Export.parse({
    generatedAt: STAMP,
    items: [call()],
    truncated: false,
    ...overrides,
  });
}

function runInfo(overrides: Partial<Run.Info> = {}): Run.Info {
  return Run.Info.parse({
    id: "run_1",
    task: "Task",
    agentID: "agt_01900000-0000-7000-8000-000000000004",
    agent: "Assistant",
    model: "test/model",
    parentRunID: null,
    sessionID: null,
    status: "completed",
    createdAt: STAMP,
    finishedAt: STAMP,
    answer: "Done",
    steps: 1,
    toolCalls: 1,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0 },
    ...overrides,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderPage(
  user: typeof admin | typeof contributor,
  ui = <AuditPage />,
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
  clearClientCache();
  mocks.toolboxCalls.mockReset();
  mocks.runGet.mockReset().mockResolvedValue(runInfo());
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

describe("AuditPage", () => {
  it("reads validated filters from the URL and generates with the parsed query", async () => {
    navigation.search = new URLSearchParams({
      from: STAMP,
      toolboxID: TOOLBOX_ID,
      runID: "run_1",
      limit: "50",
      unknown: "ignored",
    }).toString();
    mocks.toolboxCalls.mockResolvedValue(auditExport());

    renderPage(admin);

    expect(screen.getByLabelText("From (ISO time)")).toHaveValue(STAMP);
    expect(screen.getByLabelText("Toolbox ID")).toHaveValue(TOOLBOX_ID);
    expect(screen.getByLabelText("Run ID")).toHaveValue("run_1");
    expect(screen.getByLabelText("Limit (1–10000)")).toHaveValue("50");

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        expect.stringContaining("/audit?"),
      ),
    );
    expect(navigation.replace).not.toHaveBeenCalledWith(
      expect.stringContaining("unknown"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    await waitFor(() =>
      expect(mocks.toolboxCalls).toHaveBeenCalledWith({
        from: STAMP,
        toolboxID: TOOLBOX_ID,
        runID: "run_1",
        limit: 50,
      }),
    );
  });

  it("blocks invalid filters and shows the issue summary", async () => {
    renderPage(admin);

    fireEvent.change(screen.getByLabelText("Toolbox ID"), {
      target: { value: "bad" },
    });
    fireEvent.change(screen.getByLabelText("Limit (1–10000)"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByRole("link", { name: "Limit" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Toolbox" })).toBeInTheDocument();
    expect(mocks.toolboxCalls).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Toolbox ID"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Limit (1–10000)"), {
      target: { value: "20" },
    });
    expect(screen.queryByRole("link", { name: "Limit" })).toBeNull();

    mocks.toolboxCalls.mockResolvedValue(auditExport());
    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    await waitFor(() =>
      expect(mocks.toolboxCalls).toHaveBeenCalledWith({ limit: 20 }),
    );
  });

  it("shows pending and error states when generation fails", async () => {
    const pending = deferred<Audit.Export>();
    mocks.toolboxCalls.mockReturnValue(pending.promise);
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    const generating = await screen.findByRole("button", {
      name: "Generating…",
    });
    expect(generating).toBeDisabled();

    pending.reject(new Error("Audit offline"));

    expect(
      await screen.findByText("Could not generate the audit export"),
    ).toBeInTheDocument();
    expect(screen.getByText("Audit offline")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download JSON" })).toBeNull();
  });

  it("renders summary, truncated warning, redacted table and downloads JSON", async () => {
    const raw = {
      ...call(),
      arguments: "SECRET-ARGUMENT",
      output: "SECRET-OUTPUT",
      task: "SECRET-TASK",
    } as Audit.Call;
    mocks.toolboxCalls.mockResolvedValue(
      Audit.Export.parse({
        generatedAt: STAMP,
        items: [raw],
        truncated: true,
      }),
    );
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:audit-export";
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

    expect(await screen.findByText("1 call")).toBeInTheDocument();
    expect(screen.getByText(`Generated ${STAMP}`)).toBeInTheDocument();
    expect(
      screen.getByText(
        "The export reached its limit; older calls are omitted.",
      ),
    ).toBeInTheDocument();

    const table = await screen.findByRole("table", {
      name: "Redacted toolbox calls",
    });
    expect(table).toBeInTheDocument();
    expect(screen.getByText("orders_get")).toBeInTheDocument();
    expect(screen.getByText("run_1")).toBeInTheDocument();
    expect(screen.getByText(`${TOOLBOX_ID} v2`)).toBeInTheDocument();
    expect(screen.getByText(HASH)).toBeInTheDocument();
    expect(screen.getByText("api.example.com, ***")).toBeInTheDocument();
    expect(screen.getByText("Allowed")).toBeInTheDocument();
    expect(screen.getByText("OK")).toBeInTheDocument();
    expect(screen.getByText("12 ms")).toBeInTheDocument();
    expect(screen.queryByText(/SECRET-/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = blobs[0];
    expect(blob).toBeInstanceOf(Blob);
    if (!blob) throw new Error("missing exported blob");
    expect(blob.type).toBe("application/json");
    expect(clicked).toEqual({
      href: "blob:audit-export",
      download: "toolbox-audit-2026-01-01T00-00-00-000Z.json",
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:audit-export");
    const text = await blob.text();
    expect(text).toContain("orders_get");
    expect(text).not.toContain("SECRET-");
  });

  it("shows resolved part pins for each run and not recorded for old runs", async () => {
    const policyPin: Run.PartPin = {
      kind: "policy",
      id: "pol_01900000-0000-7000-8000-000000000010",
      version: 2,
      label: "production",
      hash: "b".repeat(64),
    };
    const skillPin: Run.PartPin = {
      kind: "skill",
      id: "skl_01900000-0000-7000-8000-000000000011",
      version: 1,
      hash: "c".repeat(64),
    };
    mocks.toolboxCalls.mockResolvedValue(
      auditExport({
        items: [
          call(),
          call({ runID: "run_2", seq: 2, callID: "call_2" }),
          call({ runID: "run_2", seq: 3, callID: "call_3" }),
        ],
      }),
    );
    mocks.runGet.mockImplementation((runID: string) =>
      Promise.resolve(
        runID === "run_1"
          ? runInfo({ id: runID, parts: [policyPin, skillPin] })
          : runInfo({ id: runID }),
      ),
    );
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    const resolved = await screen.findByRole("table", {
      name: "Resolved part pins for run_1",
    });
    expect(within(resolved).getByText("Policy")).toBeInTheDocument();
    expect(
      within(resolved).getByText("pol_01900000-0000-7000-8000-000000000010"),
    ).toBeInTheDocument();
    expect(within(resolved).getByText("v2")).toBeInTheDocument();
    expect(within(resolved).getByText("production")).toBeInTheDocument();
    expect(within(resolved).getByText("b".repeat(64))).toBeInTheDocument();
    expect(within(resolved).getByText("Skill")).toBeInTheDocument();
    expect(within(resolved).getByText("—")).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Resolved" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Not recorded")).toBeInTheDocument();
    expect(
      screen.queryByRole("table", { name: "Resolved part pins for run_2" }),
    ).toBeNull();
    expect(mocks.runGet).toHaveBeenCalledWith("run_1");
    expect(mocks.runGet).toHaveBeenCalledWith("run_2");
    expect(mocks.runGet).toHaveBeenCalledTimes(2);
  });

  it("shows an empty state when no calls match", async () => {
    mocks.toolboxCalls.mockResolvedValue(
      auditExport({ items: [], truncated: false }),
    );
    renderPage(admin);

    fireEvent.click(screen.getByRole("button", { name: "Generate export" }));

    expect(
      await screen.findByText("No toolbox calls recorded"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled();
  });

  it("refuses contributors with the AdminOnly message and no request", () => {
    renderPage(
      contributor,
      <AdminOnly>
        <AuditPage />
      </AdminOnly>,
    );

    expect(screen.getByText("Admin role required")).toBeInTheDocument();
    expect(
      screen.getByText("This page is limited to administrators."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Audit export" })).toBeNull();
    expect(mocks.toolboxCalls).not.toHaveBeenCalled();
  });

  it("renders Vietnamese copy in the vi locale", () => {
    render(<AuditPage />, { locale: "vi" });
    expect(
      screen.getByRole("heading", { name: "Xuất kiểm toán" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tạo bản xuất" }),
    ).toBeInTheDocument();
  });
});
