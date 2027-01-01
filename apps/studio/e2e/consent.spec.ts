import { createHash, createHmac, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";

import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type PlaywrightWorkerArgs,
} from "@playwright/test";

import type { Settings } from "@xone/contracts/settings";
import { en } from "./messages";
import { admin, idp } from "./seed";

/** The MCP sign-in flow, ending at a real program on this computer. One worker: the settings are shared. */
test.describe.configure({ mode: "serial" });

const signedOut = { cookies: [], origins: [] };
const password = "consent-test-password";
const mfaEmail = `mfa-${Date.now()}@example.com`;

let site: string;
let clientID: string;
let callback: Server;
let redirectURI: string;
let mfaSecret: string;
/** Puts the shared server's settings back, so a reused one offers no single sign-on to the other tests. */
let restore: () => Promise<void>;

/** A browser-like API session: the cookie, and the site as `Origin`. */
async function session(
  playwright: PlaywrightWorkerArgs["playwright"],
  email: string,
  secret: string,
) {
  const api = await playwright.request.newContext({
    baseURL: site,
    extraHTTPHeaders: { origin: site },
    // Not the saved browser session: signing in would replace it.
    storageState: signedOut,
  });
  await ok(api.post("/api/auth/login", { data: { email, password: secret } }));
  return api;
}

async function ok(call: ReturnType<APIRequestContext["get"]>) {
  const response = await call;
  expect(response.ok(), await response.text()).toBe(true);
  return response;
}

/** RFC 6238 with the defaults authenticator apps use. */
function totp(secret: string, step = Math.floor(Date.now() / 30_000)) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "")]
    .map((letter) => alphabet.indexOf(letter).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0xf;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

test.beforeAll(async ({ playwright }, info) => {
  site = info.project.use.baseURL!;
  callback = createServer((_, response) => {
    response.setHeader("content-type", "text/plain");
    response.end("Signed in. Return to the app.");
  });
  await new Promise<void>((done) => callback.listen(0, "127.0.0.1", done));
  const address = callback.address();
  if (!address || typeof address === "string") throw new Error("No port");
  redirectURI = `http://127.0.0.1:${address.port}/callback`;

  const api = await session(playwright, admin.email, admin.password);
  await ok(
    api.put("/api/secrets/OIDC_CLIENT_SECRET", {
      data: { value: idp.clientSecret },
    }),
  );
  const settings = (await (
    await ok(api.get("/api/settings"))
  ).json()) as Settings.Info;
  restore = async () => {
    const later = await session(playwright, admin.email, admin.password);
    const { revision } = (await (
      await ok(later.get("/api/settings"))
    ).json()) as { revision: number };
    await ok(later.put("/api/settings", { data: { ...settings, revision } }));
    await later.dispose();
  };
  await ok(
    api.put("/api/settings", {
      data: {
        ...settings,
        mcpServer: {
          ...settings.mcpServer,
          enabled: true,
          signIn: { enabled: true, clients: "listed", allowedHosts: [] },
        },
        sso: {
          providers: [
            {
              id: "acme",
              name: "Acme",
              kind: "oidc",
              issuer: idp.issuer,
              clientID: idp.clientID,
              clientSecretRef: "OIDC_CLIENT_SECRET",
              allowedEmailDomains: ["example.com"],
              defaultRole: "contributor",
              autoProvision: true,
            },
          ],
        },
      },
    }),
  );
  const client = await ok(
    api.post("/api/oauth/clients", {
      data: {
        name: "Desk app",
        redirectURIs: ["http://127.0.0.1/callback"],
      },
    }),
  );
  clientID = ((await client.json()) as { id: string }).id;

  const invited = await ok(
    api.post("/api/users/invite", {
      data: { email: mfaEmail, name: "Mfa Person", role: "contributor" },
    }),
  );
  const link = new URL(((await invited.json()) as { link: string }).link);
  const token =
    link.searchParams.get("token") ??
    new URLSearchParams(link.hash.slice(1)).get("token") ??
    link.pathname.split("/").pop();
  await ok(api.post("/api/auth/invite/accept", { data: { token, password } }));
  await api.dispose();

  const person = await session(playwright, mfaEmail, password);
  const enrolled = await ok(person.post("/api/auth/mfa/enroll"));
  mfaSecret = ((await enrolled.json()) as { secret: string }).secret;
  await ok(
    person.post("/api/auth/mfa/confirm", { data: { code: totp(mfaSecret) } }),
  );
  await person.dispose();
});

test.afterAll(async () => {
  await restore?.();
  callback.closeAllConnections();
  await new Promise((done) => callback.close(done));
});

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: site }]);
});

/** What an MCP client opens in the browser, and the verifier it keeps. */
function authorization(state = randomBytes(8).toString("hex")) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientID,
    redirect_uri: redirectURI,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${site}/api/mcp`,
    scope: "mcp",
    state,
  });
  return { path: `/oauth/authorize?${query}`, verifier, state };
}

const allow = (page: Page) =>
  page.getByRole("button", { name: en.Consent.allow, exact: true });

/** The address the app received, once the browser got there. */
async function answered(page: Page, state: string) {
  await page.waitForURL((url) => url.href.startsWith(`${redirectURI}?`));
  const url = new URL(page.url());
  expect(url.searchParams.get("state")).toBe(state);
  expect(url.searchParams.get("iss")).toBe(site);
  return url.searchParams;
}

async function exchange(
  request: APIRequestContext,
  code: string,
  verifier: string,
) {
  const response = await ok(
    request.post(`${site}/api/oauth/token`, {
      form: {
        grant_type: "authorization_code",
        client_id: clientID,
        code,
        redirect_uri: redirectURI,
        code_verifier: verifier,
      },
    }),
  );
  return ((await response.json()) as { access_token: string }).access_token;
}

/** The status of an MCP call made with only the app's token. */
async function initialize(
  playwright: PlaywrightWorkerArgs["playwright"],
  token: string,
) {
  const app = await playwright.request.newContext({ storageState: signedOut });
  const response = await app.post(`${site}/api/mcp`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    },
  });
  await app.dispose();
  return response.status();
}

async function enterPassword(page: Page, email: string, secret: string) {
  await page.getByRole("textbox", { name: en.Auth.email }).fill(email);
  await page
    .getByRole("button", { name: en.Auth.continue, exact: true })
    .click();
  await page.getByLabel(en.Auth.password).first().fill(secret);
  await page.getByRole("button", { name: en.Auth.submit, exact: true }).click();
}

test("signed in: approving returns a code, and removing the app stops it", async ({
  page,
  playwright,
}) => {
  const asked = authorization();
  const loaded = await page.goto(asked.path);
  expect(loaded!.headers()["content-security-policy"]).toContain(
    "frame-ancestors 'none'",
  );
  expect(loaded!.headers()["x-frame-options"]).toBe("DENY");
  await expect(page.getByText(en.Consent.unverifiedName)).toBeVisible();
  await expect(page.getByText("Desk app", { exact: true })).toBeVisible();
  await expect(page.getByText(new URL(redirectURI).host)).toBeVisible();
  await expect(page.getByText(en.Consent.loopback.title)).toBeVisible();
  await expect(page.getByText(admin.email)).toBeVisible();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await allow(page).click();
  const answer = await answered(page, asked.state);
  const token = await exchange(
    page.request,
    answer.get("code")!,
    asked.verifier,
  );
  expect(await initialize(playwright, token)).toBe(200);

  await page.goto("/security");
  await expect(
    page.getByRole("heading", { name: en.ConnectedApps.title }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Remove Desk app/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: en.ConnectedApps.remove, exact: true })
    .click();
  await expect(page.getByText(en.ConnectedApps.empty)).toBeVisible();
  expect(await initialize(playwright, token)).toBe(401);
});

test("signed in: denying returns access_denied, by keyboard on a small screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const asked = authorization();
  await page.goto(asked.path);
  const deny = page.getByRole("button", { name: en.Consent.deny, exact: true });
  await expect(deny).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("checkbox").focus();
  await page.keyboard.press("Tab");
  await expect(deny).toBeFocused();
  await page.keyboard.press("Enter");
  const answer = await answered(page, asked.state);
  expect(answer.get("error")).toBe("access_denied");
  expect(answer.get("code")).toBeNull();
});

test("an already used request says so and does not leave", async ({ page }) => {
  const asked = authorization();
  await page.goto(asked.path);
  // Just before the page's answer arrives, the same request is answered from elsewhere.
  await page.route("**/decision", async (route) => {
    await ok(
      page.request.post(route.request().url(), {
        headers: { origin: site },
        data: { approve: false },
      }),
    );
    await route.continue();
  });
  await allow(page).click();
  await expect(page.getByText(en.Consent.refused.ended.title)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/oauth/authorize");
});

test.describe("signed out", () => {
  test.use({ storageState: signedOut });

  test("a password sign-in comes back to the same request", async ({
    page,
  }) => {
    const asked = authorization("a state & more");
    await page.goto(asked.path);
    await expect(page).toHaveURL(/\/login\?next=/);
    await enterPassword(page, admin.email, admin.password);
    await expect(allow(page)).toBeVisible();
    expect(page.url()).toBe(`${site}${asked.path}`);
    await allow(page).click();
    expect((await answered(page, asked.state)).get("code")).toBeTruthy();
  });

  test("single sign-on comes back to the same request", async ({ page }) => {
    const asked = authorization();
    await page.goto(asked.path);
    await page
      .getByRole("button", {
        name: en.Auth.sso.button.replace("{name}", "Acme"),
      })
      .click();
    await expect(allow(page)).toBeVisible();
    expect(page.url()).toBe(`${site}${asked.path}`);
    await expect(page.getByText("sso@example.com")).toBeVisible();
    await allow(page).click();
    expect((await answered(page, asked.state)).get("code")).toBeTruthy();
  });

  test("a second factor comes back to the same request", async ({ page }) => {
    const asked = authorization();
    await page.goto(asked.path);
    await enterPassword(page, mfaEmail, password);
    // The enrolment used this time step, so the next one.
    await page
      .getByLabel(en.Auth.mfa.code)
      .fill(totp(mfaSecret, Math.floor(Date.now() / 30_000) + 1));
    await page.getByRole("button", { name: en.Auth.mfa.verify }).click();
    await expect(allow(page)).toBeVisible();
    expect(page.url()).toBe(`${site}${asked.path}`);
    await expect(page.getByText(mfaEmail)).toBeVisible();
    await allow(page).click();
    expect((await answered(page, asked.state)).get("code")).toBeTruthy();
  });
});
