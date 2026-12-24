import { expect, it, vi } from "vitest";

import { accountSource } from "./account-source";

const start = vi.hoisted(() => vi.fn());

vi.mock("@/modules/auth/client", () => ({
  client: { auth: { linkIdentityStart: start } },
}));

it("connects a provider and asks to return to the current page", async () => {
  start.mockResolvedValue({ authorizationUrl: "https://id.example.test/auth" });
  vi.stubGlobal("window", {
    location: { pathname: "/agents", search: "?tab=runs", hash: "#top" },
  });
  const navigate = vi.fn();

  await accountSource(navigate).connect("acme");

  expect(start).toHaveBeenCalledWith({
    provider: "acme",
    next: "/agents?tab=runs#top",
  });
  expect(navigate).toHaveBeenCalledWith("https://id.example.test/auth");
  vi.unstubAllGlobals();
});
