export const SOURCE_URL = "https://github.com/tuanpep/agent-factory";
export const DOCS_URL = `${SOURCE_URL}#readme`;
export const ISSUES_URL = `${SOURCE_URL}/issues`;

/** The setup steps in order. The first writes a new encryption key, so it is for a fresh checkout only. */
export const SETUP = {
  get: [
    `git clone ${SOURCE_URL}.git`,
    "cd agent-factory",
    "cp .env.example .env",
    'echo "XONE_SECRET_KEYS=k1:$(openssl rand -base64 32)" >> .env',
    'echo "XONE_SECRET_KEY_ACTIVE=k1" >> .env',
  ].join("\n"),
  admin: [
    "XONE_BOOTSTRAP_ADMIN_EMAIL=you@example.com",
    "XONE_BOOTSTRAP_ADMIN_PASSWORD=",
  ].join("\n"),
  start: "docker compose up --build",
} as const;
