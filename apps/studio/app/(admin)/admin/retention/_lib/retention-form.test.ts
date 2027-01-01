import { describe, expect, it } from "vitest";

import { CLASSES, toDraft, toPolicy, type Draft } from "./retention-form";

describe("retention form", () => {
  it("starts with nothing chosen, so nothing can be saved by accident", () => {
    const draft = toDraft(null);
    expect(CLASSES.map((name) => draft.periods[name].kind)).toEqual(
      CLASSES.map(() => ""),
    );
    expect(toPolicy(draft)).toBeUndefined();
  });

  it("needs every class, and days where days were chosen", () => {
    const draft: Draft = { ...toDraft(null), backupDays: 7 };
    for (const name of CLASSES)
      draft.periods[name] = { kind: "forever", days: "" };
    expect(toPolicy(draft)?.audit).toEqual({ kind: "forever" });
    draft.periods.chats = { kind: "days", days: "" };
    expect(toPolicy(draft)).toBeUndefined();
    draft.periods.chats = { kind: "days", days: 90 };
    const policy = toPolicy(draft)!;
    expect(policy.chats).toEqual({ kind: "days", days: 90 });
    expect(toDraft(policy)).toEqual(draft);
  });
});
