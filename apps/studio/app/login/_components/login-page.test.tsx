import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";

import { LoginPage } from "./login-page";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  search: new URLSearchParams(),
  me: vi.fn(),
  login: vi.fn(),
  mfaVerify: vi.fn(),
  ssoProviders: vi.fn(),
  passkeySignInOptions: vi.fn(),
  passkeySignIn: vi.fn(),
  passkeyMfaOptions: vi.fn(),
  passkeyMfaVerify: vi.fn(),
  getPasskey: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: {
      me: (...args: unknown[]) => mocks.me(...args),
      login: (...args: unknown[]) => mocks.login(...args),
      mfaVerify: (...args: unknown[]) => mocks.mfaVerify(...args),
      ssoProviders: (...args: unknown[]) => mocks.ssoProviders(...args),
      passkeySignInOptions: (...args: unknown[]) =>
        mocks.passkeySignInOptions(...args),
      passkeySignIn: (...args: unknown[]) => mocks.passkeySignIn(...args),
      passkeyMfaOptions: (...args: unknown[]) =>
        mocks.passkeyMfaOptions(...args),
      passkeyMfaVerify: (...args: unknown[]) => mocks.passkeyMfaVerify(...args),
    },
  },
}));

vi.mock("@/app/_lib/webauthn", () => ({
  Unsupported: class Unsupported extends Error {},
  isCancelled: () => false,
  getPasskey: (...args: unknown[]) => mocks.getPasskey(...args),
  createPasskey: vi.fn(),
}));

const user = {
  id: "usr_one",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const assertion = {
  id: "cred",
  rawId: "cred",
  type: "public-key" as const,
  clientExtensionResults: {},
  response: {
    clientDataJSON: "client",
    authenticatorData: "auth",
    signature: "sig",
  },
};

beforeEach(() => {
  mocks.search = new URLSearchParams();
  mocks.replace.mockReset();
  mocks.me.mockReset().mockRejectedValue({ status: 401 });
  mocks.login.mockReset();
  mocks.mfaVerify.mockReset();
  mocks.ssoProviders.mockReset().mockResolvedValue([]);
  mocks.passkeySignInOptions.mockReset();
  mocks.passkeySignIn.mockReset();
  mocks.passkeyMfaOptions.mockReset();
  mocks.passkeyMfaVerify.mockReset();
  mocks.getPasskey.mockReset();
});

it("asks for email first and hides the password until Continue", async () => {
  render(<LoginPage />);

  expect(await screen.findByLabelText(/^Email/)).toBeInTheDocument();
  expect(screen.queryByLabelText(/^Password/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: "alice@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  expect(await screen.findByLabelText(/^Password/)).toBeInTheDocument();
  expect(screen.getByText("alice@example.test")).toBeInTheDocument();
});

it("shows the MFA step after password sign-in and verifies the code", async () => {
  mocks.login.mockResolvedValue({
    mfaRequired: true,
    challenge: "chal_1",
    expiresAt: "2026-01-01T00:05:00.000Z",
  });
  mocks.mfaVerify.mockResolvedValue(user);
  render(<LoginPage />);

  fireEvent.change(await screen.findByLabelText(/^Email/), {
    target: { value: "alice@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(await screen.findByLabelText(/^Password/), {
    target: { value: "secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  expect(
    await screen.findByRole("heading", { name: "Two-step verification" }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Authentication code/), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));

  await waitFor(() =>
    expect(mocks.mfaVerify).toHaveBeenCalledWith({
      challenge: "chal_1",
      code: "123456",
    }),
  );
  expect(mocks.replace).toHaveBeenCalledWith("/");
});

it("starts on the MFA step when SSO returns a challenge in the query", async () => {
  mocks.search = new URLSearchParams("mfaChallenge=sso_chal");
  mocks.mfaVerify.mockResolvedValue(user);
  render(<LoginPage />);

  expect(
    await screen.findByRole("heading", { name: "Two-step verification" }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Authentication code/), {
    target: { value: "654321" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  await waitFor(() =>
    expect(mocks.mfaVerify).toHaveBeenCalledWith({
      challenge: "sso_chal",
      code: "654321",
    }),
  );
});

it("signs in with a passkey", async () => {
  mocks.passkeySignInOptions.mockResolvedValue({ challenge: "abc" });
  mocks.getPasskey.mockResolvedValue(assertion);
  mocks.passkeySignIn.mockResolvedValue(user);
  render(<LoginPage />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Sign in with a passkey" }),
  );
  await waitFor(() =>
    expect(mocks.passkeySignInOptions).toHaveBeenCalledWith({
      method: "cookie",
    }),
  );
  await waitFor(() =>
    expect(mocks.passkeySignIn).toHaveBeenCalledWith({ response: assertion }),
  );
  expect(mocks.replace).toHaveBeenCalledWith("/");
});

it("can complete the MFA step with a passkey", async () => {
  mocks.search = new URLSearchParams("mfaChallenge=chal_2");
  mocks.passkeyMfaOptions.mockResolvedValue({ challenge: "abc" });
  mocks.getPasskey.mockResolvedValue(assertion);
  mocks.passkeyMfaVerify.mockResolvedValue(user);
  render(<LoginPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
  await waitFor(() =>
    expect(mocks.passkeyMfaVerify).toHaveBeenCalledWith({
      challenge: "chal_2",
      response: assertion,
    }),
  );
  expect(mocks.replace).toHaveBeenCalledWith("/");
});
