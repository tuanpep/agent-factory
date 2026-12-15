import { describe, expect, it } from "vitest";

import en from "../messages/en.json";
import vi from "../messages/vi.json";
import { isLocale, resolveLocale } from "./config";
import { mergeMessages, messageKeys } from "./messages";

describe("locale configuration", () => {
  it("defaults missing and unsupported preferences to Vietnamese", () => {
    for (const value of [undefined, "", "fr", "../../en", null]) {
      expect(resolveLocale(value)).toBe("vi");
      expect(isLocale(value)).toBe(false);
    }
  });

  it("preserves supported preferences", () => {
    expect(resolveLocale("en")).toBe("en");
    expect(resolveLocale("vi")).toBe("vi");
  });

  it("keeps both message catalogs aligned", () => {
    expect(messageKeys(vi).sort()).toEqual(messageKeys(en).sort());
  });

  it("merges namespaces that both catalogs have", () => {
    expect(
      mergeMessages(
        { Shell: { settings: "Settings" } },
        { Shell: { nav: { agent: "Agent" } } },
      ),
    ).toEqual({ Shell: { settings: "Settings", nav: { agent: "Agent" } } });
  });
});
