# Design: suggestions before people ask

Status: smallest version built (AGE-133). Roadmap step 7.2.

## Goal

Chat can point out something useful without being asked. It is off until a person turns it on, it never acts, it uses
only what the person can already see, and anything it spends counts against their budget.

## Smallest version

- A switch in the Chat account page, off by default, kept per person in the browser. No server setting, no new route.
- When on, the new-chat page shows up to three lines, worked out in the browser from calls Chat already makes
  (`inbox.list`, `memory.list`): requests that expire within a day, finished results not yet read, and memory
  suggestions waiting for review. Access checks are the server's, so nothing new becomes visible.
- Each line is a way to look: a link to the inbox, or the memory panel. Nothing is approved, replied to, marked read
  or started.
- No model is called and no run is started, so it costs nothing.
- When off, none of these lists are read for it.

## Later, only if asked

- Suggestions a model writes. They must be ordinary runs that `admitRun` accepts, so permissions, guardrails, audit and
  the person's spending limit apply, and they must use read-only tools only.
- Keeping the choice on the server so it follows the person across browsers.
- Dismissing one line, and an admin switch to turn the feature off for everyone.

## Not done

Background or push delivery, email, and any suggestion that performs an action.
