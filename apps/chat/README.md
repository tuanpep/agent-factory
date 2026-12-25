# @xone/chat

Yellow Duck Chat: the site where people give agents tasks. Next.js 16 + Mantine UI; depends only on `@xone/contracts` and
`@xone/ui`.

Run `bun install` and `bun run dev` from the repo root: that starts this app on http://localhost:3000 and the agent
server together.

## Pages

| Path          | What it is                                                  |
| ------------- | ----------------------------------------------------------- |
| `/`           | Start a new conversation by sending the first message       |
| `/?chat=<id>` | Reopen a conversation; send follow-ups to the same agent    |
| `/?view=runs` | Inspect recent standalone runs without starting another one |
| `/login`      | Sign in; returns to a safe same-site `next` path or `/`     |

The API requires a signed-in session. Create the first admin through the server bootstrap environment, then sign in
at `/login`; the server sets the HttpOnly `xone_session` cookie, which the `/api` rewrite forwards. A 401 from any
other API call returns the browser to `/login?next=<path>`.

Language and color mode are set in the settings dialog, opened from the sidebar (`@xone/ui`).

## Configuration

The app reads the repo root `.env` (the scripts pass `--env-file=../../.env`), the same file as the agent server.
The browser always calls `/api/*`; Next.js forwards the calls in `lib/api-access.ts` to the agent server (`next.config.ts`, `app/env.ts`):

- `XONE_SERVER_URL`, if set, else `http://localhost:${XONE_PORT}` (default port 3001).

No secret reaches the browser.

## Layout

| Path                | Owns                                                                      |
| ------------------- | ------------------------------------------------------------------------- |
| `app/`              | Thin routes, root layout, error and not-found pages                       |
| `modules/agent/`    | Conversation workspace; `lib/run-state.ts` folds server events into views |
| `modules/auth/`     | Sign-in page and the shared API client that redirects on 401              |
| `lib/api-access.ts` | The API calls `proxy.ts` forwards; every other one is a 404               |
| `messages/*.json`   | This site's copy; keep keys aligned between `vi` and `en`                 |

Chat owns its theme in `app/chat-theme.css` and `app/chat-providers.tsx`. It reuses the header and language and
appearance settings from `packages/ui`. The sidebar lists agents available for new chats; existing chats keep their
original agent. Final replies render Markdown with Mantine Typography. Links must use absolute HTTPS; raw HTML and
images are not rendered. Tool approvals stay in the conversation, and Activity shows detailed events. Leaving a
conversation does not stop its run.

A reply streams in place. Above it, one line names the tools the agent used and opens into its steps; arguments and
results are only in Activity. Below it, one status line stays for the whole run and names the current phase, with the time
once it passes five seconds. The agent's plan for a step stays in the reply while its tools run. Actions are icons whose label is both tooltip and accessible name (`icon-action.tsx`).
Approval buttons keep their text, because a misread icon there would run a tool.

Layout references: [assistant-ui Thread](https://github.com/assistant-ui/assistant-ui/blob/main/apps/docs/content/docs/primitives/thread.mdx)
separates the scrollable transcript from its composer. [Open WebUI](https://github.com/open-webui/open-webui/blob/main/src/lib/components/chat/MessageInput.svelte)
keeps a growing input docked; Chat uses a compact autosizing Mantine textarea instead of a rich editor. The reply follows
[LibreChat's tool group](https://github.com/danny-avila/LibreChat/blob/main/packages/chat/src/components/parts/ToolCallGroup.tsx)
(tools named on one line) and Open WebUI's
[action row](https://github.com/open-webui/open-webui/blob/main/src/lib/components/chat/Messages/ResponseMessage.svelte)
(always shown on the latest reply, on hover for earlier ones).

## Scripts

| Script             | Purpose                                        |
| ------------------ | ---------------------------------------------- |
| `bun run check`    | Format, lint, stylelint, types, unit tests     |
| `bun run test:e2e` | Playwright on port 3100 (override with `PORT`) |

The browser suite replays transport failures without a model. To also run the opt-in real-server
scenario, start `bun run apps/server/test/fixtures/chat-server.ts` from the root. Run Playwright from
`apps/chat` with `CHAT_REAL_E2E=1` and `XONE_SERVER_URL=http://127.0.0.1:3148` on a fresh Chat port.
Restart the fixture between runs; it uses a finite scripted model and a temporary workspace. The
fixture seeds `admin@example.com` with password `chat-fixture-password`, and the real scenario signs
in through `/login`.
