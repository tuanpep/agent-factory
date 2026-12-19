// @vitest-environment node

import type { Auth } from "@xone/contracts/auth";
import { expect, it } from "vitest";

import {
  otherSessions,
  sessionDevice,
  sessionIp,
  sessionRowKey,
} from "./sessions";

const STAMP = "2026-01-01T00:00:00.000Z";

function session(overrides: Partial<Auth.Session> = {}): Auth.Session {
  return {
    id: "sid_current",
    createdAt: STAMP,
    lastSeenAt: STAMP,
    expiresAt: STAMP,
    idleExpiresAt: STAMP,
    ip: "203.0.113.5",
    userAgent: "Firefox on Linux",
    current: false,
    ...overrides,
  };
}

it("filters sessions other than the current one", () => {
  const current = session({ id: "sid_current", current: true });
  const other = session({ id: "sid_other" });
  expect(otherSessions([current, other])).toEqual([other]);
  expect(otherSessions([current])).toEqual([]);
});

it("uses a stable row key and readable device and IP fallbacks", () => {
  expect(sessionRowKey(session({ id: "sid_1" }))).toBe("sid_1");
  expect(sessionDevice(session(), "Unknown")).toBe("Firefox on Linux");
  expect(sessionDevice(session({ userAgent: "   " }), "Unknown")).toBe(
    "Unknown",
  );
  expect(sessionDevice(session({ userAgent: null }), "Unknown")).toBe(
    "Unknown",
  );
  expect(sessionIp(session(), "Unknown")).toBe("203.0.113.5");
  expect(sessionIp(session({ ip: "" }), "Unknown")).toBe("Unknown");
  expect(sessionIp(session({ ip: null }), "Unknown")).toBe("Unknown");
});
