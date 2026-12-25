// @vitest-environment jsdom
import { Presentation } from "@xone/contracts/presentation";
import { describe, expect, it } from "vitest";

import { DASHBOARD_SAMPLE, FORM_SAMPLE } from "./openui-library";
import { followUp, known, shown, valid } from "./openui-program";

const chat = (document: string): Presentation.Info => ({
  ...Presentation.CHAT,
  document,
});

describe("OpenUI program", () => {
  it("accepts the Chat library form and dashboard samples", () => {
    expect(valid(FORM_SAMPLE)).toBe(true);
    expect(valid(DASHBOARD_SAMPLE)).toBe(true);
    expect(shown(chat(DASHBOARD_SAMPLE), "fallback")?.document).toBe(
      DASHBOARD_SAMPLE,
    );
  });

  it("fails closed for an unknown library or an invalid document", () => {
    expect(
      known({
        format: "openui",
        library: "other",
        version: 1,
        document: DASHBOARD_SAMPLE,
      }),
    ).toBe(false);
    expect(
      shown(
        {
          format: "openui",
          library: "other",
          version: 1,
          document: DASHBOARD_SAMPLE,
        },
        "Plain fallback",
      ),
    ).toBeUndefined();
    expect(
      shown(chat(DASHBOARD_SAMPLE.slice(0, -1)), "Plain fallback"),
    ).toBeUndefined();
    expect(valid("root = Stack([missing])")).toBe(false);
  });

  it("turns submitted form values into the next user message", () => {
    expect(
      followUp(
        "Book this visit",
        { visit: { name: { value: "Ada" }, day: { value: "Monday" } } },
        "visit",
      ),
    ).toBe("Book this visit\n\nForm visit:\n- name: Ada\n- day: Monday");
  });
});
