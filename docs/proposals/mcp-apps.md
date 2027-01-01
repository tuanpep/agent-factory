# Interactive MCP Apps in Chat: design

Implemented, off by default, without the security review this design asks for first. Do not turn it on before that
review: see [../security/mcp-apps.md](../security/mcp-apps.md).

Covers Linear AGE-59. Where the build differs is listed in that guide.

## Goal

A connected MCP server can offer a small interface for a tool result. Chat shows it next to the text result, and it gets
no access to the Chat page, the account or the network beyond what an admin approved.

Acceptance for the build: an app cannot read Chat's cookies, storage or page, and cannot reach a host that was not
approved. The second half has one known gap (WebRTC, see [threats](#threats)) that a reviewer must rule on first.

Not in the first version: camera, microphone, geolocation and clipboard; fullscreen and picture-in-picture; `ui/message`,
`ui/update-model-context` and `ui/open-link`; sampling; app-provided tools; entrypoints; view state; nested frames;
downloads; apps in Studio or on the MCP and A2A endpoints.

## What the specification says, and where we differ

Source: [modelcontextprotocol/ext-apps](https://github.com/modelcontextprotocol/ext-apps), commit `28501ce`
(2026-12-20), `specification/2026-01-26/apps.mdx` (stable) and `specification/draft/apps.mdx`. We build against stable.

- The extension is `io.modelcontextprotocol/ui`. A client advertises it with
  `mimeTypes: ["text/html;profile=mcp-app"]`.
- A tool names its interface in `_meta.ui.resourceUri` (`ui://…`). The host reads it with `resources/read`.
  `_meta.ui.visibility` is `["model", "app"]` by default; a tool without `model` must be hidden from the model, and an
  app may call only tools with `app`, on its own server.
- The resource may declare `_meta.ui.csp` (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`) and
  `permissions`. A host may restrict further and must not allow an undeclared domain.
- App and host speak JSON-RPC 2.0 over `postMessage`. In stable, a web host wraps the app in a sandbox proxy on a
  different origin, which has `allow-scripts allow-same-origin`.
- A server without app support in the client still returns meaningful `content`.

We are stricter than the specification in these places:

| Ours                                                             | Specification                                                   | Cost                                              |
| ---------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------- |
| The frame that runs app code has `allow-scripts` only            | Draft adds `allow-same-origin`; stable requires it of the proxy | Apps that need storage or a real origin fail      |
| Declared domains apply only where an admin approved the same one | Declared domains apply                                          | An admin step for apps that load anything         |
| No wildcards, `frameDomains`, `baseUriDomains` or `permissions`  | Optional for the host                                           | Such apps degrade or fail                         |
| No `'self'` in any source list                                   | Restrictive default includes `'self'`                           | None expected                                     |
| The interface is pinned at publish                               | Host may prefetch and cache                                     | A server cannot change its app without a new sync |

If the draft's `allow-same-origin` rule becomes stable, we keep the opaque origin and document the difference.

## The code today

- `packages/agent/src/tool/mcp.ts` connects with `@modelcontextprotocol/client` (2.6.0), advertises no extension, drops
  `_meta`, turns `structuredContent` into a line of the text output, and never reads resources.
- `packages/builder/src/mcp-servers.ts` keeps one connection per toolbox version and source, and redacts known secrets.
- `packages/builder/src/toolboxes.ts` snapshots each tool's definition and hash at sync, and refuses a published tool
  whose live definition changed.
- `packages/agent/src/loop.ts` (`begin`, `admit`) runs guardrails, transforms, permission, waits and write records
  around each call a model makes. There is no way to run one call without a model.
- `apps/chat` shows calls in `run-steps.tsx`. Its CSP (`proxy.ts`) has `default-src 'self'`, so it can frame nothing
  from another origin today.

## Design

### Separate origin

The server opens a second listener that serves only the sandbox proxy page, with no session, cookie or API.
`XONE_APPS_ORIGIN` names its public address. Unset means apps are off everywhere.

It must be a different registrable domain from Chat and Studio (for example `apps.example.net` beside
`chat.example.com`), not a subdomain or only another port: cookies ignore ports, and a sibling subdomain is same-site and
can set cookies for the parent. Startup refuses a value that equals or shares a site with a configured site address.
Local development uses `127.0.0.1` for apps and `localhost` for Chat.

Chat adds exactly that origin as `frame-src` in `apps/chat/proxy.ts`.

### Frames

```
Chat page
  iframe  src=<apps>/frame/<toolboxID>/<resourceHash>  sandbox="allow-scripts allow-same-origin"  (proxy, our code)
    iframe  srcdoc=<app HTML>  sandbox="allow-scripts"                                            (app, opaque origin)
```

Both frames have an empty `allow` attribute and `referrerpolicy="no-referrer"`. Neither gets `allow-forms`,
`allow-popups`, `allow-top-navigation`, `allow-modals` or `allow-downloads`. The proxy holds nothing: no cookie, storage
or secret. `allow-same-origin` there only lets Chat check its `event.origin`.

### Content security policy

The listener sends this as a header on the proxy page; a `srcdoc` document inherits it. `<approved>` is empty by default.

```
default-src 'none'; script-src 'unsafe-inline' <approved resources>; style-src 'unsafe-inline' <approved resources>;
img-src data: <approved resources>; font-src <approved resources>; media-src data: <approved resources>;
connect-src <approved connections, or 'none'>; frame-src 'none'; worker-src 'none'; object-src 'none';
base-uri 'none'; form-action 'none'; frame-ancestors <Chat origin>
```

The header also sets `Permissions-Policy` with every feature off, `X-Content-Type-Options: nosniff` and
`Cache-Control: no-store`. Nothing from the request goes into the policy: the listener looks up the stored resource by
the path and intersects its declaration with the toolbox's current approved hosts.

`frame-src 'none'` on the proxy (and Chat's `frame-src`) should also stop the app from navigating its own frame to
another host and carrying data in the URL. A browser test must prove this in Chromium, Firefox and WebKit.

### Allowed network hosts

An admin approves exact `https://host[:port]` or `wss://host[:port]` origins per toolbox. The effective list is the
intersection with what the resource declared. Refused at save and again when the policy is built: wildcards, IP literals,
`localhost`, single-label and `.local`/`.internal` names, the Chat, Studio, API and apps hosts, and any value with a
path, userinfo or characters that could end a CSP directive.

These requests come from the user's browser, not the server, so `egress.approvedInternalHosts` does not apply, and a
public name that resolves to a private address cannot be detected.

### Admin opt-in

A toolbox record gets `apps: { enabled: false, hosts: [] }`, off by default, set only by an admin
(`PUT /api/toolboxes/:id/apps`, `admin-recent`, audited). It is head state like maintainers, not part of a version, so an
author cannot turn it on by publishing.

Only an enabled toolbox's connection advertises the extension (the SDK's `extensions` client option). Turning it on needs
a sync and publish. Turning it off takes effect at once: Chat stops rendering stored apps and app calls are refused.

### Reading and storing the interface

At sync, for each selected tool with `_meta.ui.resourceUri`, the builder calls `resources/read` on the same connection
that listed the tool. It accepts one `text/html;profile=mcp-app` content with the requested `ui://` URI, as `text` or
`blob`, within the size limit, redacts known secrets, and stores it by SHA-256. The draft version records per tool
`{ uri, hash, csp, visibility }`, taken from the content item's `_meta.ui` and falling back to the listing entry.

Publish pins that record. Studio shows the declared hosts, the size and a diff of the HTML before publish. Chat renders
the stored bytes only, so what was reviewed is what runs and what history shows. A later change on the server is visible
at the next sync and does not break the tool. A resource that fails to read or check is reported at sync, and the tool
works as text.

The record stays outside `Tool.definition`, so existing definition hashes do not change.

`visibility` is honoured whether apps are on or not: a tool without `model` is never offered to a model. This changes
behaviour for servers that send it today.

### Messages

Chat accepts a message only when `event.source` is the proxy's window and `event.origin` is the apps origin; the proxy
accepts from its parent with Chat's origin, or from its inner window. Every message is parsed against a strict schema in
`@xone/contracts`; unknown fields, methods and response ids are refused.

| Direction   | Methods                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| Proxy only  | `ui/notifications/sandbox-proxy-ready`, `ui/notifications/sandbox-resource-ready`                              |
| App to Chat | `ui/initialize`, `ui/notifications/initialized`, `ui/notifications/size-changed`, `tools/call`, `ping`         |
| Chat to app | `ui/notifications/tool-input`, `tool-result`, `tool-cancelled`, `host-context-changed`, `ui/resource-teardown` |

Anything else gets `-32601`; `notifications/message` is dropped. The proxy never forwards a `sandbox-*` method from the
app. Chat sends nothing to the app before `initialized`. Host capabilities are `serverTools` only. Host context is theme,
locale, time zone, platform, size and `displayMode: "inline"`: no user, session, run or agent identifiers, and no styles
or fonts.

### Size limits

| What                              | Limit                  | Over the limit                   |
| --------------------------------- | ---------------------- | -------------------------------- |
| App HTML, decoded                 | 1 MiB                  | Not stored; text only            |
| Declared hosts per resource       | 20                     | Not stored; text only            |
| One message in either direction   | 64 KiB                 | Refused                          |
| `structuredContent` in history    | 64 KiB                 | Left out; the app gets text only |
| Messages from one app             | 30 per second          | Frame removed                    |
| Tool calls from one app           | 1 at a time, 10/minute | Error                            |
| Frame height                      | 80 to 600 px           | Clamped                          |
| Live app frames in a conversation | 3                      | Older ones collapse              |

The limits are constants, not settings. Whether 1 MiB fits common bundled apps is not verified.

### Session history

`tool.finished` gains an optional `app: { toolboxID, resourceHash }` and, when present, `structuredContent`. The app gets
`tool-input` from `tool.called.arguments` and `tool-result` built only from what the event holds, so it sees what the
user and model see: redacted, guarded, transformed and truncated. If a guardrail or transform changed the output, or
`structuredContent` contains a known secret, `structuredContent` is dropped. Result `_meta` is not stored or passed on.

Stored: the arguments and result (as today), the reference, and the HTML once per hash. Not stored: messages, app state,
size. A reload renders the stored result and calls no tool. Stored HTML is deleted with the toolbox.

### Tool calls from an app

The app sends `tools/call { name, arguments }`. Chat posts to `POST /api/runs/:runID/calls/:callID/app-calls`, naming the
source call. The server derives everything else, and refuses unless:

- the caller owns the session, and the source run has finished;
- the toolbox still has apps enabled, and the agent can still use that toolbox version;
- the name is a tool of the same source and version, with `app` in its visibility, within what the agent selects from
  that toolbox.

The call becomes a child run of origin `app` with no model: a new engine entry point runs one given call through the
same `begin` and `admit` path, so guardrails at `tool.input` and `tool.output`, transforms, the permission policy,
reviews, connections, write records, audit and budgets apply unchanged. No second execution path.

On top of that:

- the run is tainted from the start, because the arguments come from untrusted code;
- every call that is not `read` asks, even where a rule allows it, and the reply cannot be remembered. Deny rules apply;
- `ask` is answered in Chat's own approval card, outside the frame, headed "Requested by the app from <toolbox>", with
  the tool name and arguments. A click inside a frame is never an approval;
- `tool.called` and the permission request carry `origin: "app"`, and the timeline shows the call that way.

The app receives the screened result. Nothing enters the conversation's model context in this version.

### Clients without app support

The text result is stored and returned as before; `app` and `structuredContent` are optional fields that the CLI, the MCP
and A2A endpoints and older sites ignore. In Chat the text stays visible in the call line, and a failed load, a disabled
toolbox or an unset apps origin shows only that. An app tool that returns no text gets a fixed "no text result" line.

## Threats

| Threat                                       | How it is addressed                                                                       | What remains                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Reads Chat's page, cookies or storage        | Opaque origin inside a proxy on another site                                              | Browser sandbox bugs                                          |
| Calls the Chat API as the user               | `connect-src` lacks it; no cookie cross-site; writes need an allowed `Origin`             | None expected                                                 |
| Sends data to an undeclared host             | CSP with no hosts by default; admin intersection; no forms or popups; `frame-src 'none'`  | WebRTC is not governed by `connect-src`; DNS prefetch         |
| Sends data to an approved host               | Admin approves exact hosts and is told this                                               | Accepted: that host receives anything the app has             |
| Removes or replaces CSP from inside          | Header policy, inherited by `srcdoc` and by frames the app creates                        | Must be tested                                                |
| Runs a write without the user                | Full permission path; writes always ask; approval is outside the frame                    | Reads can run without a click, within rate limits             |
| Calls another server's or a hidden tool      | Server derives the toolbox from the stored source call; visibility and selection checks   | None expected                                                 |
| Forges messages or floods Chat               | Source and origin checks, strict schemas, size and rate limits                            | A busy loop can still slow the tab                            |
| Phishes or imitates Chat                     | Fixed border and label naming the toolbox; height cap; never fullscreen; no forms, modals | Text inside the frame can still ask for a password            |
| Injects instructions into the model          | No model context or message methods; app call results do not enter the conversation       | Tool text is untrusted as today                               |
| Server swaps the app after review            | Pinned bytes by hash                                                                      | Scripts from an approved resource host can change at any time |
| Gets secrets or unscreened data from history | App sees only the screened event                                                          | Same exposure as the text result                              |
| Exploits the browser or uses heavy CPU       | Opt-in per toolbox, reviewed HTML, three live frames                                      | A sandboxed frame may share the Chat process                  |

For WebRTC, options are the CSP `webrtc 'block'` directive (browser support not verified), a separate browser-level
control, or accepting the gap for admin-approved toolboxes. Removing `RTCPeerConnection` with a script is not a boundary,
since a new frame gets a fresh one. Until this is decided, the network half of the acceptance criterion is not met.

## Work split

1. `contracts`: resource record, toolbox `apps` field and route, event and origin fields, message schemas, limits.
2. `agent`: keep `_meta.ui` in the MCP adapter, `resources/read`, advertise the extension per connection, hide app-only
   tools, return `structuredContent` beside the text.
3. `builder`: store resources by hash (memory and PostgreSQL, a new step), read them at sync, pin at publish, opt-in and
   host checks, screened `app` fields on `tool.finished`.
4. `server`: apps listener with CSP, resource download for Chat, admin route and policy, deployment docs.
5. `studio`: opt-in switch, approved hosts, HTML diff at review.
6. `chat`: frames, message bridge, `frame-src`, `api-access.ts`, text fallback. Read-only apps end here.
7. `agent`: run one call without a model (`origin: "app"`).
8. `server` and `chat`: app tool calls and approval cards.
9. Browser tests with a hostile fixture app: read cookies, storage and parent; fetch, image, form, popup, self and top
   navigation, nested frame and WebRTC to a canary host; oversized and forged messages; approval bypass.

Issues 6 and 8 should not be enabled in a release before the matching tests in 9 pass.

## Open questions for a security reviewer

1. Is the WebRTC and prefetch gap acceptable for opted-in toolboxes, or must apps wait until it can be blocked?
2. Is a separate registrable domain required, given self-hosted installs that have only one? We propose yes, with apps
   off otherwise.
3. One apps origin for all apps is safe while app frames are opaque. Is a per-toolbox proxy origin still wanted for
   process isolation?
4. May `read` calls run without a click? `readOnly` comes from the server's `readOnlyHint`, so the server decides what
   counts as a read, and the call uses the user's connection.
5. Should third-party script hosts be allowed at all, since they defeat pinning?
6. Should app-only tools need to be selected on the agent, or come with the toolbox?
7. Should the proxy page be reachable without any ticket? It serves no content of its own, but its headers reveal the
   approved hosts to anyone who knows the toolbox ID and hash.
8. Should `ui/open-link` be added later behind a confirmation that shows the whole URL?

## Not verified

- No browser behaviour here was run: header inheritance by `srcdoc`, `frame-src` blocking self-navigation, cookie and
  process isolation, `webrtc 'block'`, and prefetch.
- The SDK declares an `extensions` client option (experimental in 2.6.0); advertising the `mimeTypes` setting through it
  and reading `_meta.ui` through `tools/list` were not tried.
- Only the GitHub copy of the specification was read. The reference host and the `ext-apps` SDK were not run, and no
  real app was measured against the limits.
