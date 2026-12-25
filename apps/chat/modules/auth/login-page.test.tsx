// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BaseProviders } from "@xone/ui/components/providers";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";

import { LoginPage } from "./login-page";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  search: new URLSearchParams(),
  me: vi.fn(),
  login: vi.fn(),
  ssoProviders: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));

vi.mock("./client", () => ({
  client: {
    auth: {
      me: (...args: unknown[]) => mocks.me(...args),
      login: (...args: unknown[]) => mocks.login(...args),
      ssoProviders: (...args: unknown[]) => mocks.ssoProviders(...args),
      ssoStart: vi.fn(),
      mfaVerify: vi.fn(),
      passkeySignInOptions: vi.fn(),
      passkeySignIn: vi.fn(),
      passkeyMfaOptions: vi.fn(),
      passkeyMfaVerify: vi.fn(),
    },
  },
}));

vi.mock("./webauthn", () => ({
  Unsupported: class Unsupported extends Error {},
  isCancelled: () => false,
  getPasskey: vi.fn(),
}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

beforeEach(() => {
  mocks.search = new URLSearchParams();
  mocks.replace.mockReset();
  mocks.me.mockReset().mockRejectedValue({ status: 401 });
  mocks.login.mockReset();
  mocks.ssoProviders.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

function renderLogin() {
  return render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <BaseProviders>
        <LoginPage />
      </BaseProviders>
    </NextIntlClientProvider>,
  );
}

it("shows only the email field until Continue", async () => {
  renderLogin();

  expect(await screen.findByLabelText(/^Email/)).toBeTruthy();
  expect(screen.queryByLabelText(/^Password/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: "alice@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  expect(await screen.findByLabelText(/^Password/)).toBeTruthy();
  expect(screen.getByText("alice@example.test")).toBeTruthy();
});
