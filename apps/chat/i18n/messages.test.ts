import { mergeMessages, messageKeys } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import sharedVi from "@xone/ui/messages/vi.json";
import { createTranslator } from "next-intl";
import { expect, it } from "vitest";

import en from "@/messages/en.json";
import vi from "@/messages/vi.json";

it("keeps both message catalogs aligned", () => {
  expect(messageKeys(vi).sort()).toEqual(messageKeys(en).sort());
});

it("formats Vietnamese home strings", () => {
  const t = createTranslator({
    locale: "vi",
    messages: mergeMessages(sharedVi, vi) as unknown as typeof sharedVi &
      typeof vi,
  });
  expect(t("Shell.nav.agent")).toBe("Trợ lý");
  expect(t("Agent.assistantMissing")).toBe(
    "Trợ lý công ty hiện không dùng được. Hãy chọn trợ lý khác, hoặc nhờ quản trị viên khôi phục.",
  );
  expect(t("Agent.activityLabel")).toBe("Việc đã làm");
  expect(t("Shell.settings")).toBe(sharedVi.Shell.settings);
  expect(t("App.name")).toBe("Yellow Duck Chat");
  expect(Object.keys(mergeMessages(sharedEn, en).App)).toContain("language");
});

it("formats Vietnamese directory strings", () => {
  const t = createTranslator({
    locale: "vi",
    messages: mergeMessages(sharedVi, vi) as unknown as typeof sharedVi &
      typeof vi,
  });
  expect(t("Directory.title")).toBe("Danh mục");
  expect(t("Directory.start")).toBe("Bắt đầu trò chuyện");
  expect(t("Agent.directory")).toBe("Danh mục");
});
