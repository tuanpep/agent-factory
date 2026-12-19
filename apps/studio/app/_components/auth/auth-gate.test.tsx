import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache, resourceCache } from "../../_lib/use-request";
import { useAuth } from "./auth-context";
import { AuthGate } from "./auth-gate";

const mocks = vi.hoisted(() => {
  const replace = vi.fn();
  const listeners = new Set<() => void>();
  return {
    listeners,
    replace,
    router: { replace },
    me: vi.fn(),
    logout: vi.fn(),
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));

vi.mock("../../_lib/client", () => ({
  client: {
    auth: {
      me: (...args: unknown[]) => mocks.me(...args),
      logout: (...args: unknown[]) => mocks.logout(...args),
    },
  },
  onUnauthorized: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => {
      mocks.listeners.delete(listener);
    };
  },
}));

const user = {
  id: "usr_one",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as const;

function SignOut() {
  const { logout } = useAuth();
  return (
    <button type="button" onClick={() => void logout()}>
      Sign out
    </button>
  );
}

async function prime(key: string, value: string) {
  await resourceCache.ensure(key, () => Promise.resolve(value));
  expect(resourceCache.snapshot<string>(key).data).toBe(value);
}

beforeEach(() => {
  clearClientCache();
  mocks.listeners.clear();
  mocks.replace.mockReset();
  mocks.me.mockReset().mockResolvedValue(user);
  mocks.logout.mockReset().mockResolvedValue(undefined);
});

it("clears the client cache on logout", async () => {
  render(
    <AuthGate>
      <SignOut />
    </AuthGate>,
  );
  const button = await screen.findByRole("button", { name: "Sign out" });
  await prime("agent:usr_one", "private agent data");

  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });

  expect(resourceCache.snapshot<string>("agent:usr_one").data).toBeUndefined();
  expect(mocks.logout).toHaveBeenCalledTimes(1);
  expect(mocks.replace).toHaveBeenCalledWith("/login");
});

it("shows the mapped error message when the session check fails", async () => {
  mocks.me.mockRejectedValue({
    status: 500,
    message: "Session store down",
  });
  render(
    <AuthGate>
      <div>workspace</div>
    </AuthGate>,
  );

  expect(await screen.findByText("Session store down")).toBeInTheDocument();
});

it("clears the client cache when a request answers 401", async () => {
  render(
    <AuthGate>
      <div>workspace</div>
    </AuthGate>,
  );
  await screen.findByText("workspace");
  await prime("secrets:list", "SECRET_NAME");

  act(() => {
    mocks.listeners.forEach((listener) => listener());
  });

  expect(resourceCache.snapshot<string>("secrets:list").data).toBeUndefined();
  expect(mocks.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/login/));
});
