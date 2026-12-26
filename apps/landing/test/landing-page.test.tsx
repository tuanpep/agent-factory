import { act, fireEvent, render, screen } from "@testing-library/react";
import { messageKeys } from "@xone/ui/i18n/messages";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi as vitest } from "vitest";

import { LandingPage } from "@/app/_components/landing-page";
import { SETUP } from "@/lib/links";
import { locales } from "@/lib/locale";
import en from "@/messages/en.json";
import vi from "@/messages/vi.json";

const messages = { en, vi };

function open(locale: (typeof locales)[number]) {
  const missing = vitest.fn();
  const view = render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={messages[locale]}
      onError={missing}
    >
      <LandingPage
        locale={locale}
        chatUrl="https://chat.example.test"
        studioUrl="https://studio.example.test"
      />
    </NextIntlClientProvider>,
  );
  return { ...view, missing };
}

it("keeps both message catalogs aligned", () => {
  expect(messageKeys(vi).sort()).toEqual(messageKeys(en).sort());
});

it.each(locales)("renders %s with every message", (locale) => {
  const { missing } = open(locale);

  expect(missing).not.toHaveBeenCalled();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});

it("points every section link at a section that exists", () => {
  const { container } = open("en");
  const targets = [...container.querySelectorAll('a[href^="#"]')].map((link) =>
    link.getAttribute("href")!.slice(1),
  );

  expect(targets.length).toBeGreaterThan(0);
  for (const id of targets)
    expect(container.querySelector(`[id="${id}"]`), id).not.toBeNull();
});

it("links to the configured sites", () => {
  open("en");
  const links = (name: string) =>
    screen
      .getAllByRole("link", { name })
      .map((link) => link.getAttribute("href"));

  expect(new Set(links("Open Studio"))).toEqual(
    new Set(["https://studio.example.test"]),
  );
  expect(new Set(links("Open Chat"))).toEqual(
    new Set(["https://chat.example.test"]),
  );
});

it("copies the setup commands, and says so when it can't", async () => {
  open("en");
  const button = screen.getByRole("button", {
    name: "Copy",
    description: en.Landing.selfHost.get.title,
  });

  // jsdom has no clipboard, like a page served over plain HTTP.
  await act(async () => void fireEvent.click(button));
  expect(button).toHaveTextContent(en.Landing.copy.failed);

  const writeText = vitest.fn().mockResolvedValue(undefined);
  vitest.stubGlobal("navigator", { clipboard: { writeText } });
  await act(async () => void fireEvent.click(button));
  expect(writeText).toHaveBeenCalledWith(SETUP.get);
  expect(button).toHaveTextContent("Copied");
  vitest.unstubAllGlobals();
});
