import { expect, it } from "vitest";

import { navigationGroups } from "./shell-nav";

it("exposes only the home link for every role", () => {
  for (const role of ["contributor", "admin"] as const) {
    const groups = navigationGroups(role);
    expect(groups.map((group) => group.key)).toEqual(["home"]);
    expect(
      groups.flatMap((group) => group.items.map((item) => item.href)),
    ).toEqual(["/"]);
  }
});
