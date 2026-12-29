/** The administrator that apps/server/test/fixtures/chat-server.ts creates. */
export const admin = {
  email: "admin@example.com",
  password: "chat-fixture-password",
};

/** Where the setup project keeps the signed-in browser state; Playwright clears test-results on each run. */
export const sessionFile = "test-results/.auth/session.json";

/** Where that server's single sign-on provider listens. It signs in `sso@example.com`. */
export const idpPort = Number(process.env.STUDIO_FIXTURE_IDP_PORT ?? 3151);
export const idp = {
  issuer: `http://127.0.0.1:${idpPort}`,
  clientID: "studio-e2e",
  clientSecret: "studio-e2e-client-secret",
};
