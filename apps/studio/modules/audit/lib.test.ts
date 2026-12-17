import { expect, it } from "vitest";

import { exportFilename } from "./lib";

it("builds a timestamped audit file name", () => {
  expect(exportFilename("2026-12-17T10:20:30.000Z")).toBe(
    "toolbox-audit-2026-12-17T10-20-30-000Z.json",
  );
  expect(exportFilename("")).toBe("toolbox-audit-export.json");
});
