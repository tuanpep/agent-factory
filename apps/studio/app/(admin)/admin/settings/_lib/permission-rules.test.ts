import { describe, expect, it } from "vitest";

import { hasPermissiveWildcard } from "./permission-rules";

describe("hasPermissiveWildcard", () => {
  it("flags stored wildcard allow rules", () => {
    expect(hasPermissiveWildcard({ "*": "allow" })).toBe(true);
    expect(hasPermissiveWildcard({ "*": { "*": "allow" } })).toBe(true);
    expect(hasPermissiveWildcard({ "*": "allow", write_file: "ask" })).toBe(
      true,
    );
  });

  it("does not flag fail-closed or tool-specific rules", () => {
    expect(hasPermissiveWildcard({})).toBe(false);
    expect(hasPermissiveWildcard({ "*": "ask" })).toBe(false);
    expect(hasPermissiveWildcard({ write_file: "allow" })).toBe(false);
    expect(hasPermissiveWildcard({ "*": { "*": "ask", "*.md": "deny" } })).toBe(
      false,
    );
  });
});
