// @vitest-environment node
import { NextRequest } from "next/server";
import { expect, it } from "vitest";

import { GET } from "@/app/route";
import { localeHeader, preferredLocale } from "@/lib/locale";
import { proxy } from "@/proxy";

const request = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://0.0.0.0:3000${path}`, { headers });
const visit = (path: string, headers?: Record<string, string>) =>
  proxy(request(path, headers));

const forwarded = (response: Response) =>
  response.headers.get(`x-middleware-request-${localeHeader}`);

it.each([
  ["vi-VN,vi;q=0.9,en;q=0.8", "vi"],
  ["fr;q=0.9,vi;q=0.2,en;q=0.7", "en"],
  ["en;q=0,vi;q=0.1", "vi"],
  ["fr-FR,de", "en"],
  ["", "en"],
  [null, "en"],
])("reads %s as %s", (header, locale) => {
  expect(preferredLocale(header)).toBe(locale);
});

it("sends / to a language without exposing the container address", () => {
  const response = GET(request("/", { "accept-language": "vi" }));

  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("/vi");
  expect(response.headers.get("cache-control")).toContain("no-store");
});

it("prefers the saved language", () => {
  const response = GET(
    request("/", {
      "accept-language": "vi",
      cookie: "DX_LOCALE=en",
    }),
  );

  expect(response.headers.get("location")).toBe("/en");
});

it("remembers the language someone opens", () => {
  expect(visit("/vi").headers.get("set-cookie")).toContain("DX_LOCALE=vi");
  expect(
    visit("/vi", { cookie: "DX_LOCALE=vi" }).headers.get("set-cookie"),
  ).toBeNull();
});

it("ignores a forged language header", () => {
  expect(forwarded(visit("/vi", { [localeHeader]: "en" }))).toBe("vi");
  expect(forwarded(visit("/nope", { [localeHeader]: "xx" }))).toBe("en");
});

it("gives each response its own strict policy", () => {
  const [first, second] = [visit("/en"), visit("/en")].map((response) =>
    response.headers.get("content-security-policy"),
  );

  expect(first).toContain("'strict-dynamic'");
  expect(first).toContain("frame-ancestors 'none'");
  expect(first).not.toBe(second);
});
