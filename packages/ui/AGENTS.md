<!-- What Chat and Studio share. -->

- Holds the theme, language and appearance settings, and the page shell. It imports nothing internal and calls no API.
- Template style as in the sites (`.prettierrc.json`), named exports. Read `../../apps/chat/AGENTS.md` for the Next.js
  notes and Clean UI principles.
- `sso-providers` is the sign-in buttons of both sites; each passes its own calls. `provider-icon` holds the Google and
  GitHub marks: never edit, recolor or redraw the Google "G", and keep it on white.
- Shared copy is in `src/messages`; a site's own copy, `App.name` and `Shell.nav` included, is in its `messages/`.
- Component tests need `node` on the PATH: jsdom does not start under Bun.
