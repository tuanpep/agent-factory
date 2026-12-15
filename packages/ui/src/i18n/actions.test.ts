import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "./actions";

const { set, revalidatePath } = vi.hoisted(() => ({
  set: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ set }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));

describe("setLocale", () => {
  beforeEach(() => {
    set.mockClear();
    revalidatePath.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stores a supported locale and revalidates the layout", async () => {
    await setLocale("en");

    expect(set).toHaveBeenCalledWith("DX_LOCALE", "en", {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      httpOnly: true,
      secure: false,
      sameSite: "lax",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("marks the cookie secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");

    await setLocale("vi");

    expect(set).toHaveBeenCalledWith(
      "DX_LOCALE",
      "vi",
      expect.objectContaining({ secure: true }),
    );
  });

  it("rejects an unsupported locale without writing the cookie", async () => {
    await expect(setLocale("fr")).rejects.toThrow("Unsupported locale");

    expect(set).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
