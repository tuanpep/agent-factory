// @vitest-environment node
import { describe, expect, it } from "vitest";

import { encodeQr } from "./qr";

describe("encodeQr", () => {
  it("places the finder patterns, timing patterns and dark module on version 1", () => {
    const qr = encodeQr("A");
    expect(qr.version).toBe(1);
    expect(qr.size).toBe(21);
    const dark = (x: number, y: number) => qr.modules[y][x];
    expect(dark(0, 0)).toBe(true);
    expect(dark(1, 0)).toBe(true);
    expect(dark(2, 0)).toBe(true);
    expect(dark(3, 0)).toBe(true);
    expect(dark(4, 0)).toBe(true);
    expect(dark(5, 0)).toBe(true);
    expect(dark(6, 0)).toBe(true);
    expect(dark(7, 0)).toBe(false);
    expect(dark(3, 3)).toBe(true);
    expect(dark(3, 1)).toBe(false);
    expect(dark(1, 3)).toBe(false);
    expect(dark(6, 8)).toBe(true);
    expect(dark(6, 9)).toBe(false);
    expect(dark(8, 6)).toBe(true);
    expect(dark(9, 6)).toBe(false);
    expect(dark(8, qr.size - 8)).toBe(true);
  });

  it("grows to larger versions and rejects payloads past version 10", () => {
    const small = encodeQr(
      "otpauth://totp/Yellow%20Duck:a@b.c?secret=ABCD&issuer=Yellow%20Duck",
    );
    const medium = encodeQr(
      `otpauth://totp/Yellow%20Duck:a@b.c?secret=${"A".repeat(64)}&issuer=Yellow%20Duck`,
    );
    expect(small.version).toBeLessThanOrEqual(5);
    expect(medium.version).toBeGreaterThan(small.version);
    expect(medium.size).toBe(17 + 4 * medium.version);
    expect(() => encodeQr("x".repeat(300))).toThrow();
  });

  it("produces an all-different matrix when the payload changes", () => {
    const first = encodeQr("hello").modules.flat().join(",");
    const second = encodeQr("world").modules.flat().join(",");
    expect(first).not.toBe(second);
  });
});
