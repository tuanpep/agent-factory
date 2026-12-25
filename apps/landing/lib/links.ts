export const SOURCE_URL = "https://github.com/tuanpep/agent-factory";
export const DOCS_URL = `${SOURCE_URL}#readme`;
export const ISSUES_URL = `${SOURCE_URL}/issues`;

export const COMMANDS = [
  `git clone ${SOURCE_URL}.git`,
  "cd agent-factory",
  "cp .env.example .env",
  "docker compose up --build",
].join("\n");
