/** The administrator that apps/server/test/fixtures/chat-server.ts creates. */
export const admin = {
  email: "admin@example.com",
  password: "chat-fixture-password",
};

/** Where the setup project keeps the signed-in browser state; Playwright clears test-results on each run. */
export const sessionFile = "test-results/.auth/session.json";
