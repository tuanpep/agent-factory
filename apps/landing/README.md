# Landing

The public Yellow Duck page: the agent factory pitch and how to set it up. Next.js 16 with
plain CSS; depends only on `@xone/ui`. It has no session and never calls the agent server.

```bash
bun run dev:landing     # from the repo root, http://localhost:3003
```

Settings are read at run time:

| Variable           | Default                 | Use                                                                                                                                              |
| ------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `XONE_CHAT_URL`    | `http://localhost:3000` | Where "Open Chat" goes                                                                                                                           |
| `XONE_STUDIO_URL`  | `http://localhost:3002` | Where "Open Studio" goes                                                                                                                         |
| `XONE_LANDING_URL` | unset                   | This page's public address, for canonical links, link previews and the sitemap. While it is unset, the page asks search engines not to index it. |

- `/en` and `/vi` are the page. `/` redirects by saved language, then by the browser's, then to English.
- `proxy.ts` sets a Content-Security-Policy with a new nonce per request; `next.config.ts` sets the other headers.
- Copy lives in `messages/en.json` and `messages/vi.json`; the test keeps their keys aligned.
- `assets/` holds the link previews, which repeat the headline. Import assets from code: the Docker image has no
  `public/` folder.
