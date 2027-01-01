# MCP Apps

Interactive interfaces that an MCP server offers for a tool result, shown in Chat. The design is
[proposals/mcp-apps.md](../proposals/mcp-apps.md).

## Do not turn this on before a security review

The feature runs code from a third party inside people's conversations. Its design and implementation have **not** had
a human security review. It is off by default, and it must stay off until your security team has reviewed it.

What the review has to settle:

- **Ways out that a content policy does not close.** The policy names `webrtc 'block'`, but browsers that do not know
  the directive let an app open a WebRTC connection to any address. DNS prefetch can also leak a name. So "an app
  cannot reach a host that was not allowed" does not hold for these channels.
- **Browser coverage.** The browser test (`apps/chat/e2e/mcp-app-sandbox.spec.ts`) runs in Chromium only.
- **Approved hosts receive what the app is given**: the call's recorded arguments and result.
- **Site isolation of the apps origin.** Startup refuses an apps address whose name shares its last two labels with Chat
  or Studio. It has no public suffix list, so check the choice of domain yourself.

Where the build differs from the design:

- The run for an app's call stands alone (no parent run, no session); its origin names the source run and call.
- Only tools whose `_meta.ui` names the app can be called by an app; a tool that says nothing is not callable.
- A call from an app does not add anything to the conversation or its model context.
- The production compose file does not publish the sandbox port: route your apps domain to port 3004 in your proxy.

## Turning it on

1. Serve the sandbox on its own site, with HTTPS, on another registrable domain than Chat and Studio. For local work,
   `127.0.0.1` for apps and `localhost` for Chat are different sites.
2. Set on the server `XONE_APPS_ORIGIN` (its public address), `XONE_APPS_PORT` (default 3004) and `XONE_PUBLIC_URL`
   (Chat's address). Set `XONE_APPS_ORIGIN` on Chat too, which adds it to `frame-src`. Unset means no app is ever shown.
3. In Studio, an admin opens the toolbox's settings, turns apps on and approves the exact hosts they may reach.
4. Sync the MCP source, review each interface's HTML, and publish. Agents use the new version as usual.

Turning a toolbox off takes effect at once: Chat stops showing its apps, including past ones, and refuses their calls.

## What holds

- The app runs in a frame with `sandbox="allow-scripts"` only: an opaque origin with no cookies, storage, page access,
  popups, forms or top navigation. It sits inside a proxy page on the apps origin, which has no session and no API.
- `default-src 'none'`, no nested frames or workers. A host is allowed only when the app declares it and an admin
  approved the same one: full `https://` or `wss://` names, never wildcards, addresses or this platform's own hosts.
- The HTML shown is the stored copy the version pinned, by hash. Nothing is fetched from the server at display time.
- Chat takes messages only from its frame and origin, from a fixed list, with size and rate limits. Nothing is sent
  before the app initializes, and the app is given only the recorded (redacted and guarded) arguments and result.
- A tool call an app asks for is made by the server for the signed-in person who owns the conversation, as a run of its
  own: the same agent version, permissions, guardrails and quotas, no model, tainted from the start. Only tools the
  server marked for its app can be called. Every call that writes asks the person, outside the frame, even where a rule
  allows it, and the answer is not remembered.
- A tool marked for its app only is never offered to a model, with apps on or off.
- Clients without app support get the text result, as before.
