import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";

import { SecurityPage } from "./security-page";

const STAMP = "2026-01-01T00:00:00.000Z";

function renderSecurity() {
  const user = {
    id: "usr_01900000-0000-7000-8000-000000000001",
    name: "Admin",
    email: "admin@example.test",
    role: "admin",
    disabled: false,
    createdAt: STAMP,
    updatedAt: STAMP,
  } as const;
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <SecurityPage />
    </AuthProvider>,
  );
}
const registration = {
  id: "cred",
  rawId: "cred",
  type: "public-key" as const,
  clientExtensionResults: {},
  response: {
    clientDataJSON: "client",
    attestationObject: "attestation",
  },
};

const mocks = vi.hoisted(() => ({
  passkeys: vi.fn(),
  mfaEnroll: vi.fn(),
  mfaConfirm: vi.fn(),
  passkeyRegisterOptions: vi.fn(),
  passkeyRegister: vi.fn(),
  passkeyRemove: vi.fn(),
  createPasskey: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: {
      passkeys: (...args: unknown[]) => mocks.passkeys(...args),
      mfaEnroll: (...args: unknown[]) => mocks.mfaEnroll(...args),
      mfaConfirm: (...args: unknown[]) => mocks.mfaConfirm(...args),
      passkeyRegisterOptions: (...args: unknown[]) =>
        mocks.passkeyRegisterOptions(...args),
      passkeyRegister: (...args: unknown[]) => mocks.passkeyRegister(...args),
      passkeyRemove: (...args: unknown[]) => mocks.passkeyRemove(...args),
    },
  },
}));

vi.mock("@/app/_lib/webauthn", () => ({
  Unsupported: class Unsupported extends Error {},
  isCancelled: () => false,
  createPasskey: (...args: unknown[]) => mocks.createPasskey(...args),
  getPasskey: vi.fn(),
}));

beforeEach(() => {
  clearClientCache();
  mocks.passkeys.mockReset().mockResolvedValue([]);
  mocks.mfaEnroll.mockReset();
  mocks.mfaConfirm.mockReset();
  mocks.passkeyRegisterOptions.mockReset();
  mocks.passkeyRegister.mockReset();
  mocks.passkeyRemove.mockReset();
  mocks.createPasskey.mockReset();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:test"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

it("enrolls an authenticator with a QR code and downloads recovery codes", async () => {
  mocks.passkeys.mockResolvedValue([]);
  mocks.mfaEnroll.mockResolvedValue({
    secret: "JBSWY3DPEHPK3PXP",
    otpauthUri:
      "otpauth://totp/Yellow%20Duck:alice@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Yellow%20Duck",
  });
  mocks.mfaConfirm.mockResolvedValue({
    recoveryCodes: ["aaaa-bbbb", "cccc-dddd"],
  });
  renderSecurity();

  expect(await screen.findByText("No passkeys yet.")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Set up authenticator app" }),
  );
  expect(
    await screen.findByRole("img", { name: "Authenticator setup QR code" }),
  ).toBeInTheDocument();
  expect(screen.getByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/^Authentication code/), {
    target: { value: " 123456 " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() =>
    expect(mocks.mfaConfirm).toHaveBeenCalledWith({ code: "123456" }),
  );

  expect(
    await screen.findByText("Save these codes now. They won’t be shown again."),
  ).toBeInTheDocument();
  expect(screen.getByText("aaaa-bbbb")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Download codes" }));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(
    await screen.findByRole("button", { name: "Set up authenticator app" }),
  ).toBeInTheDocument();
});

it("lists passkeys, adds a named passkey and removes one", async () => {
  const laptop = { credentialID: "cred-1", name: "Laptop", createdAt: STAMP };
  const phone = { credentialID: "cred-2", name: "Phone", createdAt: STAMP };
  mocks.passkeys
    .mockResolvedValueOnce([laptop])
    .mockResolvedValueOnce([laptop, phone])
    .mockResolvedValue([phone]);
  mocks.passkeyRegisterOptions.mockResolvedValue({ challenge: "abc" });
  mocks.createPasskey.mockResolvedValue(registration);
  mocks.passkeyRegister.mockResolvedValue(phone);
  mocks.passkeyRemove.mockResolvedValue(undefined);
  renderSecurity();

  expect(await screen.findByText("Laptop")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Passkey name/), {
    target: { value: " Phone " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add passkey" }));
  await waitFor(() =>
    expect(mocks.passkeyRegister).toHaveBeenCalledWith({
      name: "Phone",
      response: registration,
    }),
  );
  expect(await screen.findByText("Phone")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove Laptop" }));
  await waitFor(() =>
    expect(mocks.passkeyRemove).toHaveBeenCalledWith("cred-1"),
  );
});

it("requires a passkey name before registering", async () => {
  renderSecurity();
  expect(await screen.findByText("No passkeys yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add passkey" }));
  expect(
    await screen.findByText("Enter a name up to 100 characters."),
  ).toBeInTheDocument();
  expect(mocks.passkeyRegisterOptions).not.toHaveBeenCalled();
});
